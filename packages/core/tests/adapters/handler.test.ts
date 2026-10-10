import { describe, expect, it } from "bun:test";

import { invokeRouteHandler } from "../../src/adapters/handler";
import type { RouteHandlerContext } from "../../src/router/routes";
import { error } from "../../src/server/http-error";

const ctx = (): RouteHandlerContext => ({
  request: new Request("http://localhost/users"),
  url: new URL("http://localhost/users"),
  params: {},
  query: {},
});

// ---------------------------------------------------------------------------
// Task 2: handler return-value normalization
// ---------------------------------------------------------------------------
describe("invokeRouteHandler() — return normalization", () => {
  it("serializes a plain object to JSON with status 200", async () => {
    const res = await invokeRouteHandler(async () => ({ ok: true }), ctx());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("passes a native Response through unchanged", async () => {
    const original = new Response("created", { status: 201 });
    const res = await invokeRouteHandler(async () => original, ctx());
    expect(res).toBe(original);
    expect(res.status).toBe(201);
  });

  it("serializes an array return value", async () => {
    const res = await invokeRouteHandler(async () => [1, 2, 3], ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([1, 2, 3]);
  });

  it("converts a thrown error to a 500 JSON response", async () => {
    const res = await invokeRouteHandler(async () => {
      throw new Error("boom");
    }, ctx());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "boom" });
  });

  it("wraps non-Error throws into a 500 with a string message", async () => {
    const res = await invokeRouteHandler(async () => {
      throw "plain string";
    }, ctx());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "plain string" });
  });

  it("supports synchronous (non-async) handlers", async () => {
    const res = await invokeRouteHandler(() => ({ sync: true }), ctx());
    expect(await res.json()).toEqual({ sync: true });
  });
});

// ---------------------------------------------------------------------------
// PRD-74 FR7: error(status) from a handler
// ---------------------------------------------------------------------------
describe("invokeRouteHandler() - error(status)", () => {
  it("answers a thrown error(404) with 404 and { error }", async () => {
    const res = await invokeRouteHandler(() => {
      throw error(404, "No such user");
    }, ctx());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "No such user" });
  });

  it("answers a thrown error(403) with 403", async () => {
    const res = await invokeRouteHandler(() => {
      throw error(403);
    }, ctx());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
  });
});
