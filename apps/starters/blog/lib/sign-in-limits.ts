// Limits per address, over a sliding 15 minutes, for flows/login.flow.ts. A new run or a
// cleared cookie starts the flow afresh, so the counts live in the database, not the run.
import type { Database } from "bun:sqlite";

export const LIMIT_WINDOW_MS = 15 * 60_000;
/** Wrong passwords and codes together that lock sign-in for the address. */
export const MAX_FAILURES = 5;
/** Sign-in codes emailed to one address. */
export const MAX_CODES = 5;
/** A try still pending after this was left by a crash mid-check, and stops counting. */
export const PENDING_TTL_MS = 30_000;

type LimitKind = "failure" | "code";

export interface ClaimedTry {
  readonly row: number;
  readonly email: string;
}

export type TryClaim =
  | ({ readonly kind: "claimed" } & ClaimedTry)
  | { readonly kind: "locked" }
  | { readonly kind: "busy" };

export interface SignInLimits {
  isLocked(email: string): boolean;
  /**
   * Claims a try before the password or code is checked: a pending failure, settled when
   * wrong and dropped when right. `busy` while 5 tries for the address are being checked,
   * `locked` once 5 have failed.
   */
  claimTry(email: string): TryClaim;
  /** Runs the check; a check that throws settles the try as a failure, then rethrows. */
  checkTry<T>(tried: ClaimedTry, check: () => T | Promise<T>): Promise<T>;
  /** A right answer: its try was no failure. */
  releaseTry(tried: ClaimedTry): void;
  /** A wrong answer: returns the address's failures in the window, this one included. */
  failTry(tried: ClaimedTry): number;
  clearFailures(email: string): void;
  /** Claims one code email for the address; false when it already had its 5. */
  claimCode(email: string): boolean;
}

const MAX: Record<LimitKind, number> = { failure: MAX_FAILURES, code: MAX_CODES };

export function signInLimits(database: Database, now: () => number = Date.now): SignInLimits {
  function settledFailures(email: string): number {
    const { n } = database
      .query(
        "SELECT count(*) AS n FROM sign_in_events WHERE email = ? AND kind = 'failure' AND pending = 0 AND at > ?",
      )
      .get(email, now() - LIMIT_WINDOW_MS) as { n: number };
    return n;
  }

  // Check and insert in one immediate transaction, before any await: parallel requests for
  // one address (in this process or another) can never all read the same count and go on.
  const claimRow = database.transaction((email: string, kind: LimitKind, at: number) => {
    // Expired rows of every address go here, so the table stays small without a job.
    database.run("DELETE FROM sign_in_events WHERE at <= ?", [at - LIMIT_WINDOW_MS]);
    const { n } = database
      .query(
        "SELECT count(*) AS n FROM sign_in_events WHERE email = ? AND kind = ? AND (pending = 0 OR at > ?)",
      )
      .get(email, kind, at - PENDING_TTL_MS) as { n: number };
    if (n >= MAX[kind]) return null;
    const inserted = database.run(
      "INSERT INTO sign_in_events (email, kind, at, pending) VALUES (?, ?, ?, ?)",
      [email, kind, at, kind === "failure" ? 1 : 0],
    );
    return Number(inserted.lastInsertRowid);
  });

  const settleRow = database.transaction((tried: ClaimedTry) => {
    database.run("UPDATE sign_in_events SET pending = 0 WHERE rowid = ?", [tried.row]);
    return settledFailures(tried.email);
  });

  function isLocked(email: string): boolean {
    return settledFailures(email) >= MAX_FAILURES;
  }

  function failTry(tried: ClaimedTry): number {
    return settleRow.immediate(tried);
  }

  return {
    isLocked,
    claimTry(email) {
      const row = claimRow.immediate(email, "failure", now());
      if (row !== null) return { kind: "claimed", row, email };
      return isLocked(email) ? { kind: "locked" } : { kind: "busy" };
    },
    async checkTry(tried, check) {
      try {
        return await check();
      } catch (error) {
        failTry(tried);
        throw error;
      }
    },
    releaseTry(tried) {
      database.run("DELETE FROM sign_in_events WHERE rowid = ?", [tried.row]);
    },
    failTry,
    clearFailures(email) {
      database.run("DELETE FROM sign_in_events WHERE email = ? AND kind = 'failure'", [email]);
    },
    claimCode(email) {
      return claimRow.immediate(email, "code", now()) !== null;
    },
  };
}
