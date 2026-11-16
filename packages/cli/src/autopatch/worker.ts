// PRD-159 FR3: the worker side of a supervised `fast start` (see supervisor.ts). A worker first
// serves only on a private loopback port, where the supervisor checks it; it joins the shared
// port when told to, and drains and exits when told to.

import type { AdvisoryStatus } from "../../../core/src/advisories/loader";

export interface WorkerHooks {
  privatePort: number;
  /** Up to three page paths with no parameters, for the supervisor to render. */
  routes: string[];
  /** Binds the shared port (SO_REUSEPORT) and returns it. */
  listen: () => number;
  /** Stops accepting, finishes what is in flight, and exits the process. */
  drain: () => Promise<never>;
  onStatus: (status: AdvisoryStatus) => void;
}

type SupervisorMessage =
  { type: "listen" } | { type: "drain" } | { type: "status"; feed: AdvisoryStatus };

/** Reports ready, then resolves with the shared port once the supervisor says to listen. */
export function workerHandshake(hooks: WorkerHooks): Promise<number> {
  const send = process.send?.bind(process);
  if (send === undefined) throw new Error("FAST_WORKER is set, but there is no supervisor");
  return new Promise((resolve) => {
    process.on("message", (raw: unknown) => {
      const message = raw as SupervisorMessage;
      if (message.type === "listen") {
        const port = hooks.listen();
        send({ type: "listening", port });
        resolve(port);
      } else if (message.type === "drain") {
        void hooks.drain();
      } else if (message.type === "status") {
        hooks.onStatus(message.feed);
      }
    });
    // The supervisor going away leaves no one to swap or stop this worker: stop with it.
    process.on("disconnect", () => process.exit(1));
    send({ type: "ready", port: hooks.privatePort, routes: hooks.routes });
  });
}

/** What /__fast/health reports about Fast's versions. */
export interface FastHealth {
  status: "ok";
  installed: Record<string, string>;
  running: Record<string, string>;
  /** Each patched package's installed version; null when nothing is patched. */
  patchedFrom: Record<string, string> | null;
  feed: Pick<
    AdvisoryStatus,
    "sequence" | "stale" | "codeSwaps" | "issuedAt" | "expiresAt" | "lastError"
  > | null;
}

export function fastHealth(
  installed: Record<string, string>,
  runningEnv: string | undefined,
  feed: AdvisoryStatus | null,
): FastHealth {
  let running: Record<string, string> = installed;
  try {
    if (runningEnv !== undefined && runningEnv !== "") {
      running = { ...installed, ...(JSON.parse(runningEnv) as Record<string, string>) };
    }
  } catch {
    // Not JSON: report the installed versions.
  }
  const patchedFrom = Object.fromEntries(
    Object.entries(installed).filter(([name, version]) => !Object.is(running[name], version)),
  );
  return {
    status: "ok",
    installed,
    running,
    patchedFrom: Object.keys(patchedFrom).length === 0 ? null : patchedFrom,
    feed:
      feed === null
        ? null
        : {
            sequence: feed.sequence,
            stale: feed.stale,
            codeSwaps: feed.codeSwaps,
            issuedAt: feed.issuedAt,
            expiresAt: feed.expiresAt,
            lastError: feed.lastError,
          },
  };
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** /__fast/health names versions, so it answers only on this machine. */
export function isLoopbackAddress(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK.has(address);
}
