// PRD-159 FR4: shields at the request boundary of `fast start` and `fast dev`, outermost, ahead
// of routing and every app middleware. Without a host check or active shield, options are left
// exactly as they were (no wrapper, Bun's static routes untouched); when a feed brings shields,
// the servers are reloaded with every route and the fetch wrapped, and reloaded back when the
// shields retire.

import type { AdvisoryFeed } from "../../core/src/advisories/feed";
import {
  activeShields,
  type CompiledShield,
  compileShields,
  couldMatchRoute,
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

// The request's path as the router reads it. A Host header Bun cannot place in a URL (`x/y`,
// one with `?` or `#`) can leave `req.url` relative or with the host's tail in the path; the
// shield then reads what the router will.
function pathnameOf(url: string): string {
  if (url.startsWith("/")) {
    const end = url.search(/[?#]/);
    return end === -1 ? url : url.slice(0, end);
  }
  // The common case without parsing: scheme, a plain host, then the path.
  const hostStart = url.indexOf("//") + 2;
  const pathStart = url.indexOf("/", hostStart);
  if (hostStart > 1 && pathStart !== -1 && !/[?#@\\]/.test(url.slice(hostStart, pathStart))) {
    const end = url.slice(pathStart).search(/[?#]/);
    return end === -1 ? url.slice(pathStart) : url.slice(pathStart, pathStart + end);
  }
  try {
    return new URL(url).pathname;
  } catch {
    return "/";
  }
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

// Reads a body with no usable length up to the limit; null once it goes over. The replayed
// request keeps the original's abort signal.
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
  return new Request(req.url, {
    method: req.method,
    headers,
    body: Buffer.concat(chunks),
    signal: req.signal,
  });
}

/**
 * The server as the app sees it for a replayed request: every method that takes the request
 * (`requestIP`, `timeout`, `upgrade`) is given the original, which Bun knows the socket of.
 */
function serverFor(server: object, original: Request, replay: Request): object {
  return new Proxy(server, {
    get(target, property): unknown {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]): unknown =>
        (value as (...rest: unknown[]) => unknown).apply(
          target,
          args.map((arg) => (arg === replay ? original : arg)),
        );
    },
  });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (header === null) return false;
  const bare = etag.replace(/^W\//, "");
  return header
    .split(",")
    .map((value) => value.trim())
    .some((value) => value === "*" || value.replace(/^W\//, "") === bare);
}

const NOT_MODIFIED_HEADERS = [
  "cache-control",
  "content-location",
  "content-type",
  "etag",
  "expires",
  "last-modified",
  "vary",
];

interface StaticBody {
  blob: Blob;
  headers: Headers;
  isFile: boolean;
}

// What Bun derives for a static Response route: an xxHash64 ETag for an in-memory body, the
// file's Last-Modified and type for a file body, and the Content-Length.
async function staticBody(fixed: Response): Promise<StaticBody> {
  const blob = await fixed.clone().blob();
  const headers = new Headers(fixed.headers);
  const file = blob as Blob & { name?: unknown; lastModified?: number };
  const isFile = typeof file.name === "string";
  if (isFile) {
    if (!headers.has("last-modified") && typeof file.lastModified === "number") {
      headers.set("last-modified", new Date(file.lastModified).toUTCString());
    }
  } else if (!headers.has("etag") && blob.size > 0) {
    const hash = Bun.hash.xxHash64(new Uint8Array(await blob.arrayBuffer()));
    headers.set("etag", `"${hash.toString(16).padStart(16, "0")}"`);
  }
  if (!headers.has("content-type") && blob.type !== "") headers.set("content-type", blob.type);
  headers.set("content-length", String(blob.size));
  return { blob, headers, isFile };
}

function notModified(req: Request, headers: Headers): boolean {
  const etag = headers.get("etag");
  const ifNoneMatch = req.headers.get("if-none-match");
  if (ifNoneMatch !== null) return etag !== null && etagMatches(ifNoneMatch, etag);
  const lastModified = headers.get("last-modified");
  const since = req.headers.get("if-modified-since");
  if (lastModified === null || since === null) return false;
  const modified = Date.parse(lastModified);
  const sinceTime = Date.parse(since);
  return !Number.isNaN(modified) && !Number.isNaN(sinceTime) && modified <= sinceTime;
}

// A single `bytes=` range, as Bun answers one for a file; null to serve the whole body.
function byteRange(header: string | null, size: number): [number, number] | "unsatisfiable" | null {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null;
  const [, from, to] = match;
  if (from === "" && to === "") return null;
  let start: number;
  let end: number;
  if (from === "") {
    start = Math.max(0, size - Number(to));
    end = size - 1;
  } else {
    start = Number(from);
    end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
  }
  if (start >= size || start > end) return "unsatisfiable";
  return [start, end];
}

/**
 * A static Response route as a function, answering as Bun answers the static one: ETag and
 * Last-Modified as Bun derives them, 304 to If-None-Match or If-Modified-Since, HEAD with the
 * full Content-Length, and a single byte range for a file body.
 */
function staticAnswer(fixed: Response): Answer {
  let prepared: Promise<StaticBody> | null = null;
  return async (req) => {
    prepared ??= staticBody(fixed);
    const { blob, headers, isFile } = await prepared;
    if (fixed.status === 200 && notModified(req, headers)) {
      const kept = new Headers();
      for (const name of NOT_MODIFIED_HEADERS) {
        const value = headers.get(name);
        if (value !== null) kept.set(name, value);
      }
      return new Response(null, { status: 304, headers: kept });
    }
    if (isFile && fixed.status === 200) {
      const range = byteRange(req.headers.get("range"), blob.size);
      if (range === "unsatisfiable") {
        const out = new Headers(headers);
        out.set("accept-ranges", "bytes");
        out.set("content-range", `bytes */${blob.size}`);
        out.set("content-length", "0");
        return new Response(null, { status: 416, headers: out });
      }
      if (range !== null) {
        const [start, end] = range;
        const out = new Headers(headers);
        out.set("accept-ranges", "bytes");
        out.set("content-range", `bytes ${start}-${end}/${blob.size}`);
        out.set("content-length", String(end - start + 1));
        const part = req.method === "HEAD" ? null : blob.slice(start, end + 1);
        return new Response(part, { status: 206, headers: out });
      }
    }
    if (req.method === "HEAD") return new Response(null, { status: fixed.status, headers });
    return new Response(blob, { status: fixed.status, statusText: fixed.statusText, headers });
  };
}

export function createShieldStage(
  log: (line: string) => void,
  acceptsHost?: (req: Request) => boolean,
): ShieldStage {
  let shields: CompiledShield[] = [];
  let signature = "[]";
  const counts = new Map<string, number>();
  const announced = new Set<string>();

  function hit(shield: CompiledShield, req: Request, what: string, requestId: string): void {
    const total = (counts.get(shield.label) ?? 0) + 1;
    counts.set(shield.label, total);
    shield.hits = total;
    if (total === 1) {
      const path = pathnameOf(req.url);
      const shown = path.length > 64 ? `${path.slice(0, 64)}...` : path;
      log(
        `[shield] ${shield.label} (${shield.pattern}) ${what} ${req.method} ${JSON.stringify(shown)} (request ${requestId}); further hits are counted`,
      );
    }
  }

  function guard(next: Answer): Answer {
    return (req, server) => {
      if (acceptsHost && !acceptsHost(req))
        return new Response("Misdirected Request", {
          status: 421,
          headers: { "Cache-Control": "no-store" },
        });
      if (shields.length === 0) return next(req, server);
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
        if (read === req) return next(req, server);
        if (read !== null) return next(read, serverFor(server as object, req, read) as never);
        hit(shield, req, "blocked", requestId);
        // The rest of the body is never read: the connection cannot carry another request.
        return refusal(shield.status, requestId, true);
      });
    };
  }

  // Without a host check, a Response no shield could match stays Bun's own static route, byte for
  // byte; one that some shield could match is answered by staticAnswer behind the guard.
  function wrapRoute(route: unknown, key: string, method: string | null): unknown {
    if (typeof route === "function") return guard(route as Answer);
    if (route instanceof Response) {
      if (!acceptsHost && !shields.some((shield) => couldMatchRoute(shield, key, method)))
        return route;
      return guard(staticAnswer(route));
    }
    if (typeof route === "object" && route !== null) {
      const byMethod: Record<string, unknown> = {};
      for (const [each, answer] of Object.entries(route)) {
        if (answer !== undefined) byMethod[each] = wrapRoute(answer, key, each.toUpperCase());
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
      if (!acceptsHost && shields.length === 0) return options;
      const routes = options.routes as Record<string, unknown> | undefined;
      return {
        ...options,
        ...(typeof options.fetch === "function" ? { fetch: guard(options.fetch as Answer) } : {}),
        ...(routes === undefined || routes === null
          ? {}
          : {
              routes: Object.fromEntries(
                Object.entries(routes).map(([path, route]) => [path, wrapRoute(route, path, null)]),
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
