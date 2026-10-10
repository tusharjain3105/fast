import { describe, expect, it } from "bun:test";

import { decode, encode } from "../../core/src/rpc/codec";
import { buildCatalog, callRpc } from "../src/studio/playground";
import type { StudioRoute } from "../src/studio/routes";

const ROUTES: StudioRoute[] = [
  { path: "/", kind: "page", paramNames: [], filePath: "/app/pages/page.tsx", renderMode: "ssr" },
  {
    path: "/todos/:id",
    kind: "page",
    paramNames: ["id"],
    filePath: "/app/pages/todos/[id]/page.tsx",
    renderMode: "isr",
  },
  {
    path: "/api/todos",
    kind: "api",
    paramNames: [],
    filePath: "/app/pages/api/todos/route.ts",
    methods: ["GET", "POST"],
  },
  { path: "/presence", kind: "ws", paramNames: [], filePath: "/app/pages/presence/ws.ts" },
];

const RPCS = [
  { id: "b", describe: "server/todos.server.ts#addTodo", modulePath: "server/todos.server.ts" },
  { id: "a", describe: "server/todos.server.ts#listTodos", modulePath: "server/todos.server.ts" },
  { id: "c", describe: "server/auth.server.ts#signOut", modulePath: "server/auth.server.ts" },
];

// ---------------------------------------------------------------------------
// Task 5: the endpoint list is built from the app, never declared
// ---------------------------------------------------------------------------
describe("buildCatalog() — endpoints from routes and the rpc registry", () => {
  const catalog = buildCatalog(ROUTES, RPCS, "/app");

  it("groups server functions by module, sorted by name", () => {
    expect(catalog.functions).toEqual([
      {
        module: "server/auth.server.ts",
        items: [{ kind: "rpc", id: "c", name: "signOut", module: "server/auth.server.ts" }],
      },
      {
        module: "server/todos.server.ts",
        items: [
          { kind: "rpc", id: "b", name: "addTodo", module: "server/todos.server.ts" },
          { kind: "rpc", id: "a", name: "listTodos", module: "server/todos.server.ts" },
        ],
      },
    ]);
  });

  it("lists one entry per route.ts method, with project-relative files", () => {
    expect(catalog.routes).toEqual([
      { kind: "route", method: "GET", path: "/api/todos", file: "pages/api/todos/route.ts" },
      { kind: "route", method: "POST", path: "/api/todos", file: "pages/api/todos/route.ts" },
    ]);
  });

  it("lists pages with their params, and websockets as not callable", () => {
    expect(catalog.pages.map((p) => [p.path, p.params])).toEqual([
      ["/", []],
      ["/todos/:id", ["id"]],
    ]);
    expect(catalog.sockets).toEqual([
      { kind: "ws", path: "/presence", file: "pages/presence/ws.ts" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Task 5: a Playground call uses the real endpoint and the real codec
// ---------------------------------------------------------------------------
describe("callRpc() — through the app's rpc endpoint", () => {
  it("encodes the arguments, forwards the caller's cookies, and decodes the value", async () => {
    const seen: { url: string; body: unknown; cookie: string | null }[] = [];
    const fakeFetch = async (url: string, init: RequestInit): Promise<Response> => {
      const headers = new Headers(init.headers);
      seen.push({ url, body: JSON.parse(String(init.body)), cookie: headers.get("cookie") });
      return Response.json(
        { ok: true, value: encode({ id: 4, at: new Date("2026-10-10T00:00:00Z") }) },
        { headers: { "X-Fast-Trace": "t-9" } },
      );
    };
    const result = await callRpc(
      { origin: "http://localhost:3000", id: "b", args: ["Buy milk"], cookie: "fast.session=x" },
      { fetch: fakeFetch, encode, decode },
    );
    expect(seen[0]).toEqual({
      url: "http://localhost:3000/__fast/rpc",
      body: { id: "b", args: [encode("Buy milk")] },
      cookie: "fast.session=x",
    });
    expect(result).toMatchObject({ status: 200, ok: true, traceId: "t-9" });
    expect(JSON.parse(result.body)).toEqual({ id: 4, at: "2026-10-10T00:00:00.000Z" });
    expect(result.sizeBytes).toBeGreaterThan(0);
  });

  it("returns the endpoint's error as the body", async () => {
    const fakeFetch = async (): Promise<Response> =>
      Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    const result = await callRpc(
      { origin: "http://localhost:3000", id: "b", args: [], cookie: null },
      { fetch: fakeFetch, encode, decode },
    );
    expect(result).toMatchObject({ status: 401, ok: false, traceId: null });
    expect(JSON.parse(result.body)).toEqual({ error: "Unauthorized" });
  });
});
