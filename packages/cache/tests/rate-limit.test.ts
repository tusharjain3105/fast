import { describe, expect, it } from "bun:test";

import { MemoryAdapter, RedisAdapter } from "../src";
import { redisQuota } from "../src/rate-limit";

const policy = { namespace: "accounts", windowMs: 1000, max: 4 };
describe("atomic weighted quotas", () => {
  it("accepts up to the limit under concurrency and isolates identities", async () => {
    const store = new MemoryAdapter({ now: () => 0 }).rateLimitStore(policy);
    const results = await Promise.all(Array.from({ length: 40 }, () => store.consume("a")));
    expect(results.filter((r) => r.allowed).length).toBe(4);
    expect(results.slice(0, 4).map((r) => r.remaining)).toEqual([3, 2, 1, 0]);
    expect(results.slice(4).every((r) => !r.allowed && r.retryAfterMs === 1250)).toBe(true);
    expect((await store.consume("b")).remaining).toBe(3);
  });
  it("carries the prior window, rounds up and never charges a denied retry", async () => {
    let now = 999;
    const store = new MemoryAdapter({ now: () => now }).rateLimitStore({ ...policy, max: 3 });
    for (let i = 0; i < 3; i++) await store.consume("a");
    now = 1000;
    expect(await store.consume("a")).toEqual({ allowed: false, remaining: 0, retryAfterMs: 334 });
    now = 1333;
    expect((await store.consume("a")).retryAfterMs).toBe(1);
    now = 1334;
    expect(await store.consume("a")).toEqual({ allowed: true, remaining: 0, retryAfterMs: 0 });
    expect((await store.consume("a")).retryAfterMs).toBe(333);
    now = 3000;
    expect((await store.consume("a")).remaining).toBe(2);
  });
  it("refuses capacity pressure without evicting active quotas", async () => {
    let now = 0;
    const store = new MemoryAdapter({ now: () => now, maxEntries: 1 }).rateLimitStore({
      ...policy,
      max: 1,
    });
    await store.consume("a");
    await expect(store.consume("b")).rejects.toThrow("capacity");
    expect((await store.consume("a")).allowed).toBe(false);
    now = 2000;
    expect((await store.consume("b")).allowed).toBe(true);
  });
  it("validates policy and identity before counting", async () => {
    const backend = new MemoryAdapter();
    for (const bad of [
      { max: 0 },
      { max: 1.5 },
      { windowMs: -1 },
      { windowMs: Infinity },
      { max: Number.MAX_SAFE_INTEGER },
      { namespace: "" },
    ])
      expect(() => backend.rateLimitStore({ ...policy, ...bad })).toThrow();
    await expect(backend.rateLimitStore(policy).consume("")).rejects.toThrow();
  });
  it("propagates storage failures and rejects malformed decisions", async () => {
    const offline = redisQuota(policy, async () => {
      throw new Error("offline");
    });
    await expect(offline.consume("a")).rejects.toThrow("offline");
    for (const reply of [null, [1, 0, 0, 0], [0, 0, 0, 0], [1, 4, 4, 0], [2, 0, 0, 1]]) {
      await expect(redisQuota(policy, async () => reply).consume("a")).rejects.toThrow(
        "Invalid Redis",
      );
    }
  });
  it("does not reopen the quota when the clock moves backwards", async () => {
    let now = 3000;
    const store = new MemoryAdapter({ now: () => now }).rateLimitStore({ ...policy, max: 1 });
    await store.consume("a");
    now = 1000;
    expect((await store.consume("a")).allowed).toBe(false);
    now = NaN;
    await expect(store.consume("a")).rejects.toThrow("clock");
  });
  it.skipIf(!process.env.REDIS_TEST_URL)(
    "expires idle counters and isolates policies",
    async () => {
      const client = new Bun.RedisClient(process.env.REDIS_TEST_URL);
      const keys = new Set<string>();
      const execute = async (args: string[]) => {
        const key = args[2];
        if (!key) throw new Error("Missing quota key");
        keys.add(key);
        return client.send("EVAL", args);
      };
      try {
        const opts = { max: 1, windowMs: 200, namespace: crypto.randomUUID() };
        const one = redisQuota(opts, execute);
        const two = redisQuota({ ...opts, namespace: crypto.randomUUID() }, execute);
        expect((await one.consume("shared")).allowed).toBe(true);
        expect((await two.consume("shared")).allowed).toBe(true);
        expect(keys.size).toBe(2);
        await Bun.sleep(450);
        for (const key of keys) expect(await client.send("EXISTS", [key])).toBe(0);
      } finally {
        client.close();
      }
    },
  );
  it.skipIf(!process.env.REDIS_TEST_URL)(
    "shares an atomic limit across independent Redis clients and recovers after retry",
    async () => {
      const a = new RedisAdapter({ url: process.env.REDIS_TEST_URL });
      const b = new RedisAdapter({ url: process.env.REDIS_TEST_URL });
      const namespace = crypto.randomUUID();
      try {
        const first = a.rateLimitStore({ ...policy, namespace });
        const second = b.rateLimitStore({ ...policy, namespace });
        const results = await Promise.all(
          Array.from({ length: 40 }, (_, i) => (i % 2 ? first : second).consume("one")),
        );
        expect(results.filter((r) => r.allowed)).toHaveLength(4);
        expect(results.filter((r) => !r.allowed).every((r) => r.retryAfterMs > 0)).toBe(true);
        expect((await first.consume("two")).remaining).toBe(3);
        const denied = await second.consume("one");
        expect(denied.allowed).toBe(false);
        await Bun.sleep(denied.retryAfterMs + 20);
        expect((await first.consume("one")).allowed).toBe(true);
      } finally {
        await Promise.all([a.close(), b.close()]);
      }
    },
  );
});
