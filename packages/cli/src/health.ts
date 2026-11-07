// PRD-130: the opt-in health route, `server.health`. It answers ahead of everything else the
// server does (middleware, routes, the page cache, compression, Studio), so a load balancer's
// poll costs no app code, and it reports a shutdown in progress with a 503.

export interface HealthRoute {
  readonly path: string;
  /** True once a shutdown signal arrived. */
  readonly stopping: boolean;
  answer(req: Request): Response;
  beginShutdown(): void;
}

// A literal path: no pattern, query or fragment, and no empty segment.
const HEALTH_PATH = /^(\/[A-Za-z0-9._~!$&'()+,;=@%-]+)+$/;

/** `server.health` from the `server` block: the path, or null when unset. Throws if invalid. */
export function readHealthPath(server: unknown): string | null {
  if (typeof server !== "object" || server === null) return null;
  const value = (server as { health?: unknown }).health;
  if (value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error(`fast.config.ts: server.health must be a string, not ${typeof value}.`);
  }
  if (value.startsWith("/__")) {
    throw new Error(
      `fast.config.ts: server.health ${JSON.stringify(value)} is under /__, which Fast keeps ` +
        'for its own endpoints (Studio, live reload). Pick a path such as "/healthz".',
    );
  }
  if (!HEALTH_PATH.test(value)) {
    throw new Error(
      `fast.config.ts: server.health must be a path such as "/healthz": a slash, then the path, ` +
        `with no pattern, query or fragment. Got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/**
 * The error when a route file serves the health path exactly; null otherwise. A pattern route
 * (`/[slug]`) that would match is not a conflict: the health route answers first.
 */
export function healthConflict(
  path: string,
  routes: readonly { path: string; file: string }[],
): string | null {
  const clash = routes.find((route) => Object.is(withoutTrailingSlash(route.path), path));
  if (clash === undefined) return null;
  return (
    `server.health "${path}" in fast.config.ts and ${clash.file} both serve ${path}. ` +
    "Move the route, or pick another server.health path."
  );
}

/** The error when the public folder serves a file at the health path; null otherwise. */
export function healthPublicConflict(
  path: string,
  publicUrls: readonly string[],
  publicDirName: string,
): string | null {
  if (!publicUrls.includes(path)) return null;
  return (
    `server.health "${path}" in fast.config.ts and ${publicDirName}${path} both serve ${path}. ` +
    "Move the file, or pick another server.health path."
  );
}

const HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

export function createHealthRoute(path: string): HealthRoute {
  let stopping = false;
  return {
    path,
    get stopping(): boolean {
      return stopping;
    },
    answer(req: Request): Response {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      const body = JSON.stringify({ status: stopping ? "stopping" : "ok" });
      return new Response(Object.is(req.method, "HEAD") ? null : body, {
        status: stopping ? 503 : 200,
        headers: HEADERS,
      });
    },
    beginShutdown(): void {
      stopping = true;
    },
  };
}

/** The server's fetch with the health route in front of it; the fetch itself when unset. */
export function withHealth<S, R>(
  health: HealthRoute | null,
  fetch: (req: Request, server: S) => R,
): (req: Request, server: S) => R | Response {
  if (health === null) return fetch;
  return (req, server) => {
    if (Object.is(new URL(req.url).pathname, health.path)) return health.answer(req);
    return fetch(req, server);
  };
}

export interface ShutdownOptions {
  health: HealthRoute | null;
  /** Work to finish before exiting, such as stopping the flow runner. */
  tasks: readonly (() => Promise<void>)[];
  /** Requests still being answered. */
  pending: () => number;
  limitMs: number;
}

const DRAIN_POLL_MS = 25;

async function drain(pending: () => number): Promise<void> {
  while (pending() > 0) await Bun.sleep(DRAIN_POLL_MS);
}

/**
 * What a SIGTERM or SIGINT starts: the health route turns 503 first, then the tasks run and,
 * with a health route, requests in flight finish, all within `limitMs`. The caller exits after.
 */
export async function shutdownSequence(options: ShutdownOptions): Promise<void> {
  options.health?.beginShutdown();
  const work = [
    ...options.tasks.map((task) => task().catch(() => undefined)),
    // Waiting for requests is only promised alongside the health route's 503.
    ...(options.health === null ? [] : [drain(options.pending)]),
  ];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, options.limitMs);
  });
  await Promise.race([Promise.all(work), limit]);
  clearTimeout(timer);
}
