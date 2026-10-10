// Studio's Playground (PRD-63 task 5): the app's endpoints, found rather than
// declared, and calls to its server functions made the way the app makes them.
//
// A server function is called through the real /__fast/rpc endpoint with the
// real codec, so middleware, request context and the rpc allowlist apply to a
// Playground call exactly as they do to the app's own.

import { relative } from "node:path";

import { RPC_PATH } from "../../../core/src/rpc/endpoint";
import { TRACE_HEADER } from "../../../core/src/server/trace";
import type { StudioRoute } from "./routes";

export interface RpcFunction {
  kind: "rpc";
  id: string;
  name: string;
  module: string;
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
): EndpointCatalog {
  const rel = (file: string): string => relative(projectPath, file);

  const byModule = new Map<string, RpcFunction[]>();
  for (const rpc of rpcs) {
    const name = rpc.describe.slice(rpc.describe.lastIndexOf("#") + 1);
    const items = byModule.get(rpc.modulePath) ?? [];
    items.push({ kind: "rpc", id: rpc.id, name, module: rpc.modulePath });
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
  /** Pretty-printed JSON of the decoded value, or of the endpoint's error. */
  body: string;
  traceId: string | null;
}

export interface RpcCall {
  origin: string;
  id: string;
  args: unknown[];
  /** The Studio page's own cookies, so the call runs as the developer's session. */
  cookie: string | null;
}

export interface RpcCallDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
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
  const text = await res.text();
  const durationMs = performance.now() - start;

  let body: string;
  try {
    const payload = JSON.parse(text) as { ok?: boolean; value?: unknown; error?: unknown };
    body = JSON.stringify(
      payload.ok === true ? deps.decode(payload.value) : { error: payload.error },
      null,
      2,
    );
  } catch {
    body = text;
  }

  return {
    status: res.status,
    ok: res.ok,
    durationMs,
    sizeBytes: Buffer.byteLength(text),
    headers: [...res.headers.entries()],
    body,
    traceId: res.headers.get(TRACE_HEADER),
  };
}
