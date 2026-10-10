// Studio's Playground (PRD-81 task 5): the app's endpoints, found rather than
// declared, and calls to its server functions made the way the app makes them.
//
// A server function is called through the real /__fast/rpc endpoint with the
// real codec, so middleware, request context and the rpc allowlist apply to a
// Playground call exactly as they do to the app's own.

import { relative } from "node:path";

import { RPC_PATH } from "../../../core/src/rpc/endpoint";
import { TRACE_HEADER } from "../../../core/src/server/trace";
import type { StudioRoute } from "./routes";

export interface RpcSignature {
  params: { name: string; type: string; optional: boolean; defaultValue?: string }[];
  returns: string | null;
}

export interface RpcFunction {
  kind: "rpc";
  id: string;
  name: string;
  module: string;
  /** Read from the module's source; null when it could not be (PRD-82). */
  signature: RpcSignature | null;
}

export interface RouteEndpoint {
  kind: "route";
  method: string;
  path: string;
  file: string;
}

export interface PageEndpoint {
  kind: "page";
  path: string;
  file: string;
  params: string[];
}

export interface SocketEndpoint {
  kind: "ws";
  path: string;
  file: string;
}

export interface EndpointCatalog {
  functions: { module: string; items: RpcFunction[] }[];
  routes: RouteEndpoint[];
  pages: PageEndpoint[];
  sockets: SocketEndpoint[];
}

export interface RegisteredRpc {
  id: string;
  describe: string;
  modulePath: string;
}

export function buildCatalog(
  routes: readonly StudioRoute[],
  rpcs: readonly RegisteredRpc[],
  projectPath: string,
  signatures: Record<string, Record<string, RpcSignature>> = {},
): EndpointCatalog {
  const rel = (file: string): string => relative(projectPath, file);

  const byModule = new Map<string, RpcFunction[]>();
  for (const rpc of rpcs) {
    const name = rpc.describe.slice(rpc.describe.lastIndexOf("#") + 1);
    const items = byModule.get(rpc.modulePath) ?? [];
    const signature = signatures[rpc.modulePath]?.[name] ?? null;
    items.push({ kind: "rpc", id: rpc.id, name, module: rpc.modulePath, signature });
    byModule.set(rpc.modulePath, items);
  }
  const functions = [...byModule.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([module, items]) => ({
      module,
      items: items.sort((a, b) => a.name.localeCompare(b.name)),
    }));

  return {
    functions,
    routes: routes
      .filter((r) => r.kind === "api")
      .flatMap((r) =>
        (r.methods ?? []).map((method): RouteEndpoint => ({
          kind: "route",
          method,
          path: r.path,
          file: rel(r.filePath),
        })),
      ),
    pages: routes
      .filter((r) => r.kind === "page")
      .map((r) => ({ kind: "page", path: r.path, file: rel(r.filePath), params: r.paramNames })),
    sockets: routes
      .filter((r) => r.kind === "ws")
      .map((r) => ({ kind: "ws", path: r.path, file: rel(r.filePath) })),
  };
}

export interface PlaygroundResult {
  status: number;
  ok: boolean;
  durationMs: number;
  sizeBytes: number;
  headers: [string, string][];
  /** Pretty-printed JSON of the decoded value or error, or the body as it came. */
  body: string;
  traceId: string | null;
  /** Present when the call ran as a dry run. */
  dryRun?: { rolledBack: boolean; isolated: boolean };
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface PlaygroundOptions {
  /** Roll back the call's database writes (PRD-82 task 2). */
  dryRun: boolean;
}

// ---------------------------------------------------------------------------
// Call as (PRD-82): a profile is a set of cookies. The browser cannot set a
// Cookie header on fetch, so Studio's server sends every Playground request.
// ---------------------------------------------------------------------------
export type CookieProfile = { mode: "tab" } | { mode: "none" } | { mode: "custom"; cookie: string };

/** The Cookie header a profile sends, given the Studio tab's own. */
export function resolveCookie(profile: CookieProfile, tabCookie: string | null): string | null {
  if (profile.mode === "tab") return tabCookie;
  if (profile.mode === "none") return null;
  const normalised = profile.cookie
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => pair !== "")
    .join("; ");
  return normalised === "" ? null : normalised;
}

async function readResult(
  res: Response,
  start: number,
  pretty: (text: string) => string,
): Promise<PlaygroundResult> {
  const text = await res.text();
  return {
    status: res.status,
    ok: res.ok,
    durationMs: performance.now() - start,
    sizeBytes: Buffer.byteLength(text),
    headers: [...res.headers.entries()],
    body: pretty(text),
    traceId: res.headers.get(TRACE_HEADER),
  };
}

export interface RpcCall {
  origin: string;
  id: string;
  args: unknown[];
  /** The Cookie header to send: the chosen profile's, or null for none. */
  cookie: string | null;
}

export interface RpcCallDeps {
  fetch: Fetch;
  encode: (value: unknown) => unknown;
  decode: (value: unknown) => unknown;
}

export async function callRpc(call: RpcCall, deps: RpcCallDeps): Promise<PlaygroundResult> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (call.cookie !== null) headers.cookie = call.cookie;

  const start = performance.now();
  const res = await deps.fetch(`${call.origin}${RPC_PATH}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: call.id, args: call.args.map((a) => deps.encode(a)) }),
  });
  return readResult(res, start, (text) => {
    try {
      const payload = JSON.parse(text) as { ok?: boolean; value?: unknown; error?: unknown };
      return JSON.stringify(
        payload.ok === true ? deps.decode(payload.value) : { error: payload.error },
        null,
        2,
      );
    } catch {
      return text;
    }
  });
}

export interface PlainRequest {
  origin: string;
  method: string;
  /** Path and query on this server. */
  path: string;
  headers: Record<string, string>;
  body?: string;
  cookie: string | null;
}

export async function sendRequest(
  request: PlainRequest,
  deps: { fetch: Fetch },
): Promise<PlaygroundResult> {
  // Studio forwards with the developer's cookies, so it must never be pointed elsewhere.
  if (!request.path.startsWith("/") || request.path.startsWith("//")) {
    throw new Error("The path must start with a single /, on this dev server.");
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    // The profile decides the cookies; a Cookie typed into the headers would bypass it.
    if (name.toLowerCase() !== "cookie") headers[name] = value;
  }
  if (request.cookie !== null) headers.cookie = request.cookie;

  const start = performance.now();
  const res = await deps.fetch(`${request.origin}${request.path}`, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    redirect: "manual",
  });
  return readResult(res, start, (text) => {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  });
}
