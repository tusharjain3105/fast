// `@fast/core/testing`: calling an app's server functions from `bun test` the way
// the browser does (PRD-82), and driving a flow's runs on a fake clock (PRD-149). A
// call goes through the same endpoint code as a real one, so the app's middleware,
// its request context and the rpc codec all apply. Studio's Playground writes tests
// that use it.

import { join } from "node:path";

import type { DbInstance } from "./db";
import { scanMiddleware } from "./middleware/scan";
import type { MiddlewareEntry } from "./middleware/types";
import { createRouteIndex } from "./router/scanner";
import { decode, encode } from "./rpc/codec";
import { withRequestContext } from "./rpc/context";
import { handleRpcRequest, RPC_PATH } from "./rpc/endpoint";
import { rpcId } from "./rpc/marker";
import { lookupRpc, registerRpcModule } from "./rpc/registry";

export {
  type RecordedEffect,
  TEST_FLOW_EPOCH,
  type TestFlow,
  type TestFlowEffects,
  type TestFlowOptions,
  type TestFlowServer,
  testFlow,
} from "./flow/test-flow";

export interface RpcTesterOptions {
  /** The app's root: the directory holding routes/ and its server modules. */
  root: string;
  /** Relative to root. Defaults to "routes"; match fast.config.ts routesDir if the app sets it. */
  routesDir?: string;
}

export interface RpcCallOptions {
  /** Sent as the request's Cookie header, e.g. "user=ada". */
  cookie?: string;
  /** Run the call in a transaction on this database and roll it back. */
  rollback?: DbInstance;
}

export interface RpcTestResult<T> {
  status: number;
  ok: boolean;
  value?: T;
  error?: string;
  headers: Headers;
}

export interface RpcTester {
  call: <T = unknown>(
    module: string,
    name: string,
    args?: unknown[],
    options?: RpcCallOptions,
  ) => Promise<RpcTestResult<T>>;
}

export function createRpcTester(options: RpcTesterOptions): RpcTester {
  const routesDir = options.routesDir ?? "routes";
  let middleware: Promise<MiddlewareEntry[]> | null = null;
  const loaded = new Set<string>();

  async function ensureModule(module: string): Promise<void> {
    if (loaded.has(module)) return;
    // Registered under its root-relative name, exactly as the dev server does.
    registerRpcModule(
      module,
      (await import(join(options.root, module))) as Record<string, unknown>,
    );
    loaded.add(module);
  }

  async function send(
    module: string,
    name: string,
    args: unknown[],
    cookie?: string,
  ): Promise<Response> {
    const id = rpcId(module, name);
    if (lookupRpc(id) === undefined) {
      throw new Error(`${module} has no rpc() export named ${name}.`);
    }
    middleware ??= scanMiddleware(join(options.root, routesDir), {
      routeFiles: () => createRouteIndex(join(options.root, routesDir)).files(),
    });
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (cookie !== undefined) headers.cookie = cookie;
    return handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ id, args: args.map((a) => encode(a)) }),
      }),
      {
        withContext: withRequestContext,
        middleware: { entries: await middleware, routesDir },
      },
    );
  }

  async function call<T>(
    module: string,
    name: string,
    args: unknown[] = [],
    callOptions: RpcCallOptions = {},
  ): Promise<RpcTestResult<T>> {
    await ensureModule(module);
    const db = callOptions.rollback?._db;
    if (db !== undefined) db.run("BEGIN");
    let res: Response;
    try {
      res = await send(module, name, args, callOptions.cookie);
    } finally {
      if (db?.inTransaction) db.run("ROLLBACK");
    }
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      value?: unknown;
      error?: string;
    };
    const result: RpcTestResult<T> = { status: res.status, ok: res.ok, headers: res.headers };
    if (payload.ok === true) result.value = decode(payload.value) as T;
    else if (typeof payload.error === "string") result.error = payload.error;
    return result;
  }

  return { call };
}
