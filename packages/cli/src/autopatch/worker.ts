// PRD-159 FR3: the worker side of a supervised `fast start` (see supervisor.ts). A worker first
// serves only on a private loopback port, where the supervisor checks it; it joins the shared
// port when told to, and drains and exits when told to.

import type { AdvisoryFeed } from "../../../core/src/advisories/feed";
import type { AdvisoryStatus } from "../../../core/src/advisories/loader";
import type { ShieldStatus } from "../shield-stage";
import { type ServedPatch, servedPatches } from "./overlay";

export interface WorkerHooks {
  privatePort: number;
  /** Up to three page paths with no parameters, for the supervisor to render. */
  routes: string[];
  /** Binds the shared port (SO_REUSEPORT), stops the private one, and returns the port. */
  listen: () => number;
  /** Stops accepting, finishes what is in flight, and exits the process. */
  drain: () => Promise<never>;
  /** The feed's state and the verified feed itself, for /__fast/health and the shields. */
  onStatus: (status: AdvisoryStatus, feed: AdvisoryFeed | null) => void;
}

type SupervisorMessage =
  | { type: "listen" }
  | { type: "drain" }
  | { type: "status"; feed: AdvisoryStatus; current: AdvisoryFeed | null };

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
        hooks.onStatus(message.feed, message.current);
        send({ type: "applied" });
      }
    });
    // The supervisor going away leaves no one to swap or stop this worker: stop with it.
    process.on("disconnect", () => process.exit(1));
    // What the overlay actually served, not what this worker was told to run.
    const loaded: ServedPatch[] = servedPatches();
    send({ type: "ready", port: hooks.privatePort, routes: hooks.routes, loaded });
  });
}

/** What /__fast/health tells a caller on this machine, not behind a proxy. */
export interface FastHealth {
  ok: true;
  installed: Record<string, string>;
  /** The installed versions, with each patch the overlay really served modules from. */
  running: Record<string, string>;
  /** Each patched package's installed version; null when nothing is patched. */
  patchedFrom: Record<string, string> | null;
  feed: Pick<
    AdvisoryStatus,
    "sequence" | "stale" | "codeSwaps" | "issuedAt" | "expiresAt" | "lastError"
  > | null;
  /** The shields in force and how often each has matched. */
  shields: ShieldStatus[];
}

export function fastHealth(
  installed: Record<string, string>,
  served: readonly ServedPatch[],
  feed: AdvisoryStatus | null,
  shields: ShieldStatus[] = [],
): FastHealth {
  const running: Record<string, string> = { ...installed };
  for (const patch of served) running[patch.name] = patch.version;
  const patchedFrom = Object.fromEntries(
    Object.entries(installed).filter(([name, version]) => !Object.is(running[name], version)),
  );
  return {
    ok: true,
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
    shields,
  };
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const PROXY_HEADERS = ["forwarded", "via"];

/**
 * Whether a /__fast/health caller may see versions: a loopback socket and no sign of a proxy
 * in front (`Forwarded`, `Via`, any `X-Forwarded-*`). A proxy on the same host that strips
 * those headers would pass; it should not forward /__fast/* at all.
 */
export function mayReadDetails(address: string | undefined, headers: Headers): boolean {
  if (address === undefined || !LOOPBACK.has(address)) return false;
  for (const name of PROXY_HEADERS) if (headers.has(name)) return false;
  for (const name of headers.keys()) if (name.startsWith("x-forwarded-")) return false;
  return true;
}

/** The answer for /__fast/health: `{ ok: true }` for anyone, the details for this machine. */
export function healthAnswer(
  address: string | undefined,
  headers: Headers,
  details: () => FastHealth,
): Response {
  return Response.json(mayReadDetails(address, headers) ? details() : { ok: true }, {
    headers: { "Cache-Control": "no-store" },
  });
}
