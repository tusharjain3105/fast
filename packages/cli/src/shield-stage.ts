// PRD-159 FR4: shields at the request boundary of `fast start` and `fast dev`, outermost, ahead
// of routing and every app middleware. With no active shield the server's options are left
// exactly as they were (no wrapper, Bun's static routes untouched); when a feed brings shields,
// the servers are reloaded with every route and the fetch wrapped, and reloaded back when the
// shields retire.

import type { AdvisoryFeed } from "../../core/src/advisories/feed";
import {
  activeShields,
  type CompiledShield,
  compileShields,
  decide,
  type ShieldRequest,
  type ShieldVersions,
} from "../../core/src/advisories/shields";
import { newRequestId } from "../../core/src/server/hidden-error";

export interface ShieldStatus {
  shield: string;
  advisory: string;
  severity: string;
  action: string;
  hits: number;
}

type Answer = (req: Request, server: never) => unknown;

interface ServeLike {
  fetch?: unknown;
  routes?: unknown;
}

export interface ShieldStage {
  /** Recompiles from a feed; true when the active set changed. */
  update(feed: AdvisoryFeed | null, versions: ShieldVersions): boolean;
  readonly size: number;
  /** The options with the shield stage in front, or the same object with none active. */
  wrap<O extends ServeLike>(options: O): O;
  status(): ShieldStatus[];
}

function pathnameOf(url: string): string {
  const start = url.indexOf("/", url.indexOf("//") + 2);
  if (start === -1) return "/";
  let end = url.length;
  const query = url.indexOf("?", start);
  if (query !== -1) end = query;
  const hash = url.indexOf("#", start);
  if (hash !== -1 && hash < end) end = hash;
  return url.slice(start, end);
}

function shieldRequest(req: Request): ShieldRequest {
  let query: URLSearchParams | null = null;
  let search: string | null = null;
  return {
    method: req.method,
    pathname: () => pathnameOf(req.url),
    headers: req.headers,
    queryHas: (key) => {
      if (search === null) {
        const mark = req.url.indexOf("?");
        search = mark === -1 ? "" : (req.url.slice(mark + 1).split("#")[0] ?? "");
      }
      if (search === "") return false;
      // No escape or `+` and the key nowhere in it: absent, with nothing parsed.
      if (!search.includes(key) && !search.includes("%") && !search.includes("+")) return false;
      query ??= new URLSearchParams(search);
      return query.has(key);
    },
  };
}

function refusal(status: 400 | 403, requestId: string, closeConnection: boolean): Response {
  return Response.json(
    { error: status === 403 ? "Forbidden" : "Bad Request", requestId },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(closeConnection ? { Connection: "close" } : {}),
      },
    },
  );
}

// Reads a body with no usable length up to the limit; null once it goes over.
async function readUpTo(req: Request, limit: number): Promise<Request | null> {
  const body = req.body;
  if (body === null) return req;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  const headers = new Headers(req.headers);
  headers.delete("transfer-encoding");
  headers.set("content-length", String(size));
  return new Request(req.url, { method: req.method, headers, body: Buffer.concat(chunks) });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (header === null) return false;
  const bare = etag.replace(/^W\//, "");
  return header
    .split(",")
    .map((value) => value.trim())
    .some((value) => value === "*" || value.replace(/^W\//, "") === bare);
}

const NOT_MODIFIED_HEADERS = ["cache-control", "content-location", "etag", "expires", "vary"];

/**
 * A static Response route as a function, answering as Bun does for the static one: a 304 to
 * a matching If-None-Match, no body to HEAD, and a fresh copy of the response otherwise.
 */
function staticAnswer(fixed: Response): Answer {
  const etag = fixed.headers.get("etag");
  return (req) => {
    if (etag !== null && etagMatches(req.headers.get("if-none-match"), etag)) {
      const headers = new Headers();
      for (const name of NOT_MODIFIED_HEADERS) {
        const value = fixed.headers.get(name);
        if (value !== null) headers.set(name, value);
      }
      return new Response(null, { status: 304, headers });
    }
    if (req.method === "HEAD") {
      return new Response(null, { status: fixed.status, headers: fixed.headers });
    }
    return fixed.clone();
  };
}

export function createShieldStage(log: (line: string) => void): ShieldStage {
  let shields: CompiledShield[] = [];
  let signature = "[]";
  const counts = new Map<string, number>();
  const announced = new Set<string>();

  function hit(shield: CompiledShield, req: Request, what: string, requestId: string): void {
    const total = (counts.get(shield.label) ?? 0) + 1;
    counts.set(shield.label, total);
    shield.hits = total;
    if (total === 1) {
      log(
        `[shield] ${shield.label} ${what} ${req.method} ${pathnameOf(req.url)} (request ${requestId}); further hits are counted`,
      );
    }
  }

  function guard(next: Answer): Answer {
    return (req, server) => {
      const decision = decide(shields, shieldRequest(req), (shield) =>
        hit(shield, req, "stripped a header from", newRequestId()),
      );
      if (decision.kind === "pass") return next(req, server);
      const requestId = newRequestId();
      if (decision.kind === "reject") {
        hit(decision.shield, req, "blocked", requestId);
        return refusal(decision.shield.status, requestId, false);
      }
      const { shield, limit } = decision;
      return readUpTo(req, limit).then((read) => {
        if (read !== null) return next(read, server);
        hit(shield, req, "blocked", requestId);
        // The rest of the body is never read: the connection cannot carry another request.
        return refusal(shield.status, requestId, true);
      });
    };
  }

  function wrapRoute(route: unknown): unknown {
    if (typeof route === "function") return guard(route as Answer);
    if (route instanceof Response) return guard(staticAnswer(route));
    if (typeof route === "object" && route !== null) {
      const byMethod: Record<string, unknown> = {};
      const done = new Map<unknown, unknown>();
      for (const [method, answer] of Object.entries(route)) {
        if (answer === undefined) continue;
        const wrapped = done.get(answer) ?? wrapRoute(answer);
        done.set(answer, wrapped);
        byMethod[method] = wrapped;
      }
      return byMethod;
    }
    return route;
  }

  return {
    update(feed, versions): boolean {
      const active = activeShields(feed, versions);
      const next = JSON.stringify(active);
      if (next === signature) return false;
      signature = next;
      shields = compileShields(active);
      for (const shield of shields) {
        shield.hits = counts.get(shield.label) ?? 0;
        if (announced.has(shield.label)) continue;
        announced.add(shield.label);
        const action =
          shield.action === "reject" ? `reject ${shield.status}` : `strip ${shield.header}`;
        log(`[shield] ${shield.label} active (${shield.severity}): ${action}`);
      }
      return true;
    },
    get size(): number {
      return shields.length;
    },
    wrap<O extends ServeLike>(options: O): O {
      if (shields.length === 0) return options;
      const routes = options.routes as Record<string, unknown> | undefined;
      return {
        ...options,
        ...(typeof options.fetch === "function" ? { fetch: guard(options.fetch as Answer) } : {}),
        ...(routes === undefined || routes === null
          ? {}
          : {
              routes: Object.fromEntries(
                Object.entries(routes).map(([path, route]) => [path, wrapRoute(route)]),
              ),
            }),
      };
    },
    status: (): ShieldStatus[] =>
      shields.map((shield) => ({
        shield: shield.label,
        advisory: shield.advisoryId,
        severity: shield.severity,
        action: shield.action,
        hits: counts.get(shield.label) ?? 0,
      })),
  };
}
