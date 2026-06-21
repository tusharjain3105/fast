import { describe, expect, it } from "bun:test";

import { Elysia } from "elysia";

import { fastElysiaPlugin } from "../../src/adapters/elysia";
import type { RouteHandler } from "../../src/router/routes";

// oxlint-disable-next-line typescript/no-explicit-any -- test stub page component
const page = () => null as any;

const apiHandlers: RouteHandler[] = [
  // API-only path (no co-located page).
  { path: "/items", method: "GET", handler: async () => [{ id: 1 }], filePath: "" },
  {
    path: "/items",
    method: "POST",
    handler: async () => Response.json({ created: true }, { status: 201 }),
    filePath: "",
  },
  {
    path: "/items/:id",
    method: "DELETE",
    handler: async () => new Response(null, { status: 204 }),
    filePath: "",
  },
  // Co-located with a page at /users.
  { path: "/users", method: "GET", handler: async () => ({ users: ["a"] }), filePath: "" },
  // API-only path whose handler throws.
  {
    path: "/boom",
    method: "GET",
    handler: async () => {
      throw new Error("kaboom");
    },
    filePath: "",
  },
];

const pages = [{ path: "/users", page }];

function makeApp(): Elysia {
  return new Elysia().use(fastElysiaPlugin(pages, [], apiHandlers));
}

// ---------------------------------------------------------------------------
// Task 4: route.ts registration + dual-response GET
// ---------------------------------------------------------------------------
describe("fastElysiaPlugin — API route registration", () => {
  it("registers a GET route handler and serializes the result", async () => {
    const res = await makeApp().handle(new Request("http://localhost/items"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: 1 }]);
  });

  it("registers a POST route handler", async () => {
    const res = await makeApp().handle(new Request("http://localhost/items", { method: "POST" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ created: true });
  });

  it("registers a DELETE route handler with a path param", async () => {
    const res = await makeApp().handle(
      new Request("http://localhost/items/42", { method: "DELETE" }),
    );
    expect(res.status).toBe(204);
  });

  it("returns 500 JSON when a handler throws", async () => {
    const res = await makeApp().handle(new Request("http://localhost/boom"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "kaboom" });
  });
});

describe("fastElysiaPlugin — dual-response GET (co-located page + route.ts)", () => {
  it("serves full SSR HTML for an html request", async () => {
    const res = await makeApp().handle(
      new Request("http://localhost/users", { headers: { Accept: "text/html" } }),
    );
    expect(res.headers.get("Content-Type")).toInclude("text/html");
    expect(await res.text()).toInclude("SSR Output for /users");
  });

  it("serves the route.ts handler JSON for an api request", async () => {
    const res = await makeApp().handle(
      new Request("http://localhost/users", { headers: { Accept: "application/json" } }),
    );
    expect(res.headers.get("Content-Type")).toInclude("application/json");
    expect(await res.json()).toEqual({ users: ["a"] });
  });

  it("serves a JSON partial for a nav request", async () => {
    const res = await makeApp().handle(
      new Request("http://localhost/users", { headers: { "X-Fast-Nav": "1" } }),
    );
    expect(res.headers.get("Content-Type")).toInclude("application/json");
    const body = (await res.json()) as { html: string; head: unknown };
    expect(typeof body.html).toBe("string");
    expect(body).toHaveProperty("head");
  });
});

describe("fastElysiaPlugin — non-co-located pages unaffected", () => {
  it("a page with no route.ts still renders HTML normally", async () => {
    const app = new Elysia().use(fastElysiaPlugin([{ path: "/about", page }], [], apiHandlers));
    const res = await app.handle(
      new Request("http://localhost/about", { headers: { Accept: "application/json" } }),
    );
    // No co-located handler => Accept: json is irrelevant; still SSR HTML.
    expect(res.headers.get("Content-Type")).toInclude("text/html");
    expect(await res.text()).toInclude("SSR Output for /about");
  });
});
