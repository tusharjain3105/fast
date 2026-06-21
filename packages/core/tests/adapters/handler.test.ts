import { describe, expect, it } from "bun:test";

import { invokeRouteHandler } from "../../src/adapters/handler";
import type { RouteHandlerContext } from "../../src/router/routes";

const ctx = (): RouteHandlerContext => ({
  request: new Request("http://localhost/users"),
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
