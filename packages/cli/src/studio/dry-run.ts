// Playground dry runs (PRD-82 task 2): a call whose database writes are undone.
//
// The call runs inside a transaction on the app's one createDb() handle, which is
// then rolled back. That transaction would also swallow any other request's
// writes made while it is open, so while a dry run is in flight the dev server
// holds every other app request at the gate. The dry run's own request carries a
// one-time token and passes. A held request waits at most `timeoutMs`; past that
// it proceeds, and the dry run reports that it could not be isolated.

import type { Database } from "bun:sqlite";

export const DRY_RUN_HEADER = "X-Fast-Dry-Run";

export interface Isolation {
  /** True once a held request gave up waiting and ran inside the transaction. */
  breached: boolean;
}

export interface RequestGate {
  wait: (req: Request) => Promise<void>;
  hold: <T>(fn: (token: string, isolation: Isolation) => Promise<T>) => Promise<T>;
}

export function createRequestGate(options: { timeoutMs?: number } = {}): RequestGate {
  const timeoutMs = options.timeoutMs ?? 10_000;
  let current: { token: string; released: Promise<void>; isolation: Isolation } | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  async function wait(req: Request): Promise<void> {
    const held = current;
    if (held === null || req.headers.get(DRY_RUN_HEADER) === held.token) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    const outcome = await Promise.race([held.released.then(() => "released" as const), timedOut]);
    clearTimeout(timer);
    if (outcome === "timeout") held.isolation.breached = true;
  }

  function hold<T>(fn: (token: string, isolation: Isolation) => Promise<T>): Promise<T> {
    const run = queue.then(async () => {
      let release = (): void => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const isolation: Isolation = { breached: false };
      current = { token: crypto.randomUUID(), released, isolation };
      try {
        return await fn(current.token, isolation);
      } finally {
        current = null;
        release();
      }
    });
    // The next dry run waits for this one whether it succeeds or not.
    queue = run.catch(() => undefined);
    return run;
  }

  return { wait, hold };
}

/** Runs `fn` inside a transaction on `db` and always rolls it back. */
export async function runInRollback<T>(db: Database, fn: () => Promise<T>): Promise<T> {
  if (db.inTransaction) {
    throw new Error(
      "The database is already in a transaction, so a dry run could not wrap the call. " +
        "Turn Dry run off to run it for real.",
    );
  }
  db.run("BEGIN");
  try {
    return await fn();
  } finally {
    if (db.inTransaction) db.run("ROLLBACK");
  }
}
