import { describe, expect, it } from "bun:test";

import { decode, encode } from "../../core/src/rpc/codec";
import { buildCatalog, callRpc, resolveCookie, sendRequest } from "../src/studio/playground";
import type { StudioRoute } from "../src/studio/routes";

const ROUTES: StudioRoute[] = [
  { path: "/", kind: "page", paramNames: [], filePath: "/app/routes/page.tsx", renderMode: "ssr" },
  {
    path: "/todos/:id",
    kind: "page",
    paramNames: ["id"],
    filePath: "/app/routes/todos/[id]/page.tsx",
    renderMode: "isr",
  },
  {
    path: "/api/todos",
    kind: "api",
    paramNames: [],
    filePath: "/app/routes/api/todos/route.ts",
    methods: ["GET", "POST"],
  },
  { path: "/presence", kind: "ws", paramNames: [], filePath: "/app/routes/presence/ws.ts" },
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
        items: [
          {
            kind: "rpc",
            id: "c",
            name: "signOut",
            module: "server/auth.server.ts",
            signature: null,
          },
        ],
      },
      {
        module: "server/todos.server.ts",
        items: [
          {
            kind: "rpc",
            id: "b",
            name: "addTodo",
            module: "server/todos.server.ts",
            signature: null,
          },
          {
            kind: "rpc",
            id: "a",
            name: "listTodos",
            module: "server/todos.server.ts",
            signature: null,
          },
        ],
      },
    ]);
  });

  it("attaches each function's signature when its source was read (PRD-82)", () => {
    const signature = {
      params: [{ name: "title", type: "string", optional: false }],
      returns: null,
    };
    const withSigs = buildCatalog(ROUTES, RPCS, "/app", {
      "server/todos.server.ts": { addTodo: signature },
    });
    const todos = withSigs.functions.find((g) => g.module === "server/todos.server.ts");
    expect(todos?.items[0]?.signature).toEqual(signature);
    expect(todos?.items[1]?.signature).toBeNull();
  });

  it("lists one entry per route.ts method, with project-relative files", () => {
    expect(catalog.routes).toEqual([
      { kind: "route", method: "GET", path: "/api/todos", file: "routes/api/todos/route.ts" },
      { kind: "route", method: "POST", path: "/api/todos", file: "routes/api/todos/route.ts" },
    ]);
  });

  it("lists pages with their params, and websockets as not callable", () => {
    expect(catalog.pages.map((p) => [p.path, p.params])).toEqual([
      ["/", []],
      ["/todos/:id", ["id"]],
    ]);
    expect(catalog.sockets).toEqual([
      { kind: "ws", path: "/presence", file: "routes/presence/ws.ts" },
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

// ---------------------------------------------------------------------------
// PRD-82 Task 1: every Playground request goes through Studio, with a profile's cookies
// ---------------------------------------------------------------------------
describe("sendRequest() — forwarded to the app", () => {
  type Seen = { url: string; method: string; headers: Headers; body: string | null };

  function recorder(response: Response): {
    seen: Seen[];
    fetch: (u: string, i: RequestInit) => Promise<Response>;
  } {
    const seen: Seen[] = [];
    return {
      seen,
      fetch: async (url, init) => {
        seen.push({
          url,
          method: String(init.method),
          headers: new Headers(init.headers),
          body: init.body === undefined ? null : String(init.body),
        });
        return response;
      },
    };
  }

  it("forwards method, path, headers and body, and returns the response and its trace", async () => {
    const r = recorder(
      new Response('{"ok":true}', {
        status: 201,
        headers: { "X-Fast-Trace": "t-1", "content-type": "application/json" },
      }),
    );
    const result = await sendRequest(
      {
        origin: "http://localhost:3000",
        method: "POST",
        path: "/api/todos?x=1",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: '{"title":"a"}',
        cookie: "user=ada",
      },
      { fetch: r.fetch },
    );
    expect(r.seen[0]?.url).toBe("http://localhost:3000/api/todos?x=1");
    expect(r.seen[0]?.method).toBe("POST");
    expect(r.seen[0]?.body).toBe('{"title":"a"}');
    expect(r.seen[0]?.headers.get("cookie")).toBe("user=ada");
    expect(r.seen[0]?.headers.get("accept")).toBe("application/json");
    expect(result).toMatchObject({ status: 201, ok: true, traceId: "t-1" });
    expect(JSON.parse(result.body)).toEqual({ ok: true });
  });

  it("sends no cookie at all for Anonymous, whatever the headers say", async () => {
    const r = recorder(new Response("hi"));
    await sendRequest(
      {
        origin: "http://x",
        method: "GET",
        path: "/",
        headers: { Cookie: "sneaky=1" },
        cookie: null,
      },
      { fetch: r.fetch },
    );
    expect(r.seen[0]?.headers.get("cookie")).toBeNull();
    expect(r.seen[0]?.body).toBeNull();
  });

  it("refuses a path that is not on this server", async () => {
    const r = recorder(new Response("hi"));
    for (const path of ["https://evil.example/", "//evil.example/x"]) {
      await expect(
        sendRequest(
          { origin: "http://x", method: "GET", path, headers: {}, cookie: null },
          { fetch: r.fetch },
        ),
      ).rejects.toThrow("The path must start with a single /");
    }
    expect(r.seen).toHaveLength(0);
  });
});

describe("resolveCookie() — which cookies a profile sends", () => {
  it("uses the tab's own cookies, none, or the profile's", () => {
    expect(resolveCookie({ mode: "tab" }, "fast.session=s")).toBe("fast.session=s");
    expect(resolveCookie({ mode: "tab" }, null)).toBeNull();
    expect(resolveCookie({ mode: "none" }, "fast.session=s")).toBeNull();
    expect(resolveCookie({ mode: "custom", cookie: " user=ada ; theme=dark " }, "x=1")).toBe(
      "user=ada; theme=dark",
    );
    expect(resolveCookie({ mode: "custom", cookie: "" }, "x=1")).toBeNull();
  });
});
