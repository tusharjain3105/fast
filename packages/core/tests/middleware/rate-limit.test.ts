import { expect, it } from "bun:test";

import { createRequestContext } from "../../src/rpc/context";
import { type MiddlewareContext, rateLimit } from "../../src/server";

function context(): MiddlewareContext {
  const url = new URL("https://example.test/account");
  return { ...createRequestContext(new Request(url)), url };
}
it("validates policies once before serving", () => {
  for (const bad of [
    { max: 0 },
    { max: 1.5 },
    { window: "no" },
    { window: "0s" },
    { namespace: "" },
    { storeTimeoutMs: 0 },
  ]) {
    expect(() => rateLimit({ window: "1m", max: 2, ...bad })).toThrow();
  }
});
it("fails closed without an identity or when a store rejects", async () => {
  let calls = 0;
  const next = async () => {
    calls++;
    return new Response("handler");
  };
  const options = { window: "1m", max: 1 };
  const broken = rateLimit({
    ...options,
    key: () => "one",
    namespace: "tests",
    store: {
      rateLimitStore: () => ({
        consume: async () => {
          throw new Error("store details");
        },
      }),
    },
  });
  for (const middleware of [rateLimit(options), broken]) {
    const response = await middleware(context(), next);
    expect(response?.status).toBe(503);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(await response?.text()).not.toContain("store details");
  }
  expect(calls).toBe(0);
});
it("counts by custom identity, preserves responses and propagates downstream errors", async () => {
  const middleware = rateLimit({ window: "1m", max: 1, key: (ctx) => String(ctx.user) });
  const next = async () => new Response("ok", { status: 201, headers: { "X-App": "test" } });
  const user = { ...context(), user: "first" };
  const response = await middleware(user, next);
  expect(response?.status).toBe(201);
  expect(response?.headers.get("X-App")).toBe("test");
  expect(await response?.text()).toBe("ok");
  expect((await middleware(user, next))?.status).toBe(429);
  await expect(
    Promise.resolve(
      middleware({ ...user, user: "second" }, async () => {
        throw new Error("downstream");
      }),
    ),
  ).rejects.toThrow("downstream");
});

it("denies a stalled quota lookup and leaves the handler untouched", async () => {
  let handled = false;
  const limited = rateLimit({
    window: "30s",
    max: 1,
    namespace: "stalled",
    storeTimeoutMs: 20,
    key: () => "trial",
    store: {
      rateLimitStore: () => ({ consume: () => new Promise<never>(() => {}) }),
    },
  });
  const response = await limited(context(), async () => {
    handled = true;
    return new Response("handler");
  });
  expect(response?.status).toBe(503);
  expect(handled).toBe(false);
});
