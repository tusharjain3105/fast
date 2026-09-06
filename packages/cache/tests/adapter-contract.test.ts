import { afterAll, describe, expect, it } from "bun:test";

import { MemoryAdapter } from "../src/adapters/memory";
import { RedisAdapter } from "../src/adapters/redis";
import type { CacheAdapter } from "../src/adapters/types";

// The memory and redis backends are meant to be swappable. This suite runs the
// same behavioural contract against both, so a divergence shows up here rather
// than as a production-only bug after someone sets REDIS_URL.

const REDIS_URL = process.env.REDIS_TEST_URL ?? "redis://127.0.0.1:6379";

async function redisReachable(): Promise<boolean> {
  const Ctor = (globalThis as unknown as { Bun?: { RedisClient?: new (u: string) => unknown } }).Bun
    ?.RedisClient;
  if (Ctor === undefined) return false;
  try {
    const client = new Ctor(REDIS_URL) as { connect(): Promise<unknown>; close(): void };
    await client.connect();
    client.close();
    return true;
  } catch {
    return false;
  }
}

const hasRedis = await redisReachable();
if (!hasRedis) {
  console.warn(
    `[cache] No Redis at ${REDIS_URL}, so the redis half of this contract is skipped.\n` +
      `        The command shapes it sends are covered without a server by\n` +
      `        redis-adapter.test.ts. What is skipped here is whether a real\n` +
      `        server agrees, which only a real server can answer.\n` +
      `        To run it:  docker run --rm -p 6379:6379 redis:7-alpine`,
  );
}

const backends: { name: string; make: () => CacheAdapter; skip: boolean }[] = [
  { name: "memory", make: () => new MemoryAdapter(), skip: false },
  { name: "redis", make: () => new RedisAdapter({ url: REDIS_URL }), skip: !hasRedis },
];

const opened: CacheAdapter[] = [];
afterAll(async () => {
  await Promise.all(opened.map((a) => a.close()));
});

for (const backend of backends) {
  const suite = backend.skip ? describe.skip : describe;

  suite(`CacheAdapter contract - ${backend.name}`, () => {
    // Keys are namespaced per run so a shared Redis does not leak state between
    // this suite and whatever else is using the same database.
    const ns = `fastcachetest:${backend.name}:${Bun.randomUUIDv7()}:`;
    const adapter = backend.make();
    opened.push(adapter);
    const key = (k: string) => `${ns}${k}`;

    it("reports a miss as undefined", async () => {
      expect(await adapter.get(key("absent"))).toBeUndefined();
    });

    it("round-trips a value", async () => {
      await adapter.set(key("a"), "hello");
      expect(await adapter.get(key("a"))).toBe("hello");
    });

    it("round-trips an empty string as a hit, not a miss", async () => {
      await adapter.set(key("empty"), "");
      expect(await adapter.get(key("empty"))).toBe("");
    });

    it("overwrites an existing value", async () => {
      await adapter.set(key("over"), "one");
      await adapter.set(key("over"), "two");
      expect(await adapter.get(key("over"))).toBe("two");
    });

    it("refuses to store when the ttl is not positive", async () => {
      await adapter.set(key("zerottl"), "v", 0);
      expect(await adapter.get(key("zerottl"))).toBeUndefined();
    });

    it("expires a key after its ttl", async () => {
      // One second is the smallest ttl Redis's EX accepts, so this suite pays a
      // real second rather than mocking; it is the only way to prove the redis
      // path actually sets an expiry.
      await adapter.set(key("ttl"), "v", 1);
      expect(await adapter.get(key("ttl"))).toBe("v");
      await Bun.sleep(1_200);
      expect(await adapter.get(key("ttl"))).toBeUndefined();
    });

    it("deletes and reports the number of keys that existed", async () => {
      await adapter.set(key("d1"), "1");
      await adapter.set(key("d2"), "2");
      expect(await adapter.del(key("d1"), key("d2"), key("d-absent"))).toBe(2);
      expect(await adapter.get(key("d1"))).toBeUndefined();
    });

    it("deletes nothing for an empty key list", async () => {
      expect(await adapter.del()).toBe(0);
    });

    it("mget keeps positions and marks misses as undefined", async () => {
      await adapter.set(key("m1"), "1");
      await adapter.set(key("m3"), "3");
      expect(await adapter.mget([key("m1"), key("m-absent"), key("m3")])).toEqual([
        "1",
        undefined,
        "3",
      ]);
    });

    it("mget of nothing is an empty list", async () => {
      expect(await adapter.mget([])).toEqual([]);
    });

    it("incrBy treats a missing key as zero", async () => {
      const k = key("counter");
      expect(await adapter.incrBy(k, 3)).toBe(3);
      expect(await adapter.incrBy(k, 2)).toBe(5);
    });

    it("expire reports false for a key that does not exist", async () => {
      expect(await adapter.expire(key("expire-absent"), 30)).toBe(false);
    });

    it("expire reports true for a key that does", async () => {
      await adapter.set(key("expire-present"), "v");
      expect(await adapter.expire(key("expire-present"), 30)).toBe(true);
    });

    it("delivers a published message to a subscriber", async () => {
      const channel = key("chan");
      const received: string[] = [];
      const off = await adapter.subscribe(channel, (m) => received.push(m));
      await adapter.publish(channel, "ping");
      await Bun.sleep(120);
      await off();
      expect(received).toEqual(["ping"]);
    });

    it("stops delivering after unsubscribe", async () => {
      const channel = key("chan-off");
      const received: string[] = [];
      const off = await adapter.subscribe(channel, (m) => received.push(m));
      await adapter.publish(channel, "one");
      await Bun.sleep(120);
      await off();
      await adapter.publish(channel, "two");
      await Bun.sleep(120);
      expect(received).toEqual(["one"]);
    });
  });
}
