import { beforeEach, describe, expect, it } from "bun:test";

import { MemoryAdapter } from "../src/adapters/memory";
import { type Cache, createCache } from "../src/cache";

describe("createCache", () => {
  let cache: Cache;
  let adapter: MemoryAdapter;
  beforeEach(() => {
    adapter = new MemoryAdapter({ maxEntries: 64 });
    cache = createCache({ adapter });
  });

  it("round-trips structured values", async () => {
    interface Row {
      id: number;
      tags: string[];
      nested: { ok: boolean };
    }
    const row: Row = { id: 1, tags: ["a", "b"], nested: { ok: true } };
    await cache.set<Row>("u:1", row);
    expect(await cache.get<Row>("u:1")).toEqual(row);
  });

  it("returns undefined for a miss but null for a cached null", async () => {
    // "This user has no profile" is a real answer worth caching. If a cached null
    // read back as a miss, every request would re-run the miss path forever.
    await cache.set<null>("u:2", null);
    expect(await cache.get<null>("u:2")).toBeNull();
    expect(await cache.get<null>("u:404")).toBeUndefined();
  });

  it("namespaces keys so two caches on one adapter cannot collide", async () => {
    const a = createCache({ adapter, namespace: "feed" });
    const b = createCache({ adapter, namespace: "user" });
    await a.set<string>("1", "from-feed");
    await b.set<string>("1", "from-user");
    expect(await a.get<string>("1")).toBe("from-feed");
    expect(await b.get<string>("1")).toBe("from-user");
  });

  describe("remember", () => {
    it("runs the loader on a miss and caches the result", async () => {
      let calls = 0;
      const load = async () => {
        calls++;
        return { v: 42 };
      };
      expect(await cache.remember("k", 60, load)).toEqual({ v: 42 });
      expect(await cache.remember("k", 60, load)).toEqual({ v: 42 });
      expect(calls).toBe(1);
    });

    it("runs the loader once for concurrent misses on the same key", async () => {
      // Without single-flight, a cold cache under load stampedes the database:
      // every concurrent request misses and every one of them runs the query.
      let calls = 0;
      let release!: (v: number) => void;
      const gate = new Promise<number>((r) => {
        release = r;
      });
      const load = () => {
        calls++;
        return gate;
      };
      const all = Promise.all([
        cache.remember("k", 60, load),
        cache.remember("k", 60, load),
        cache.remember("k", 60, load),
      ]);
      release(7);
      expect(await all).toEqual([7, 7, 7]);
      expect(calls).toBe(1);
    });

    it("does not merge concurrent misses on different keys", async () => {
      let calls = 0;
      const load = async () => ++calls;
      const [a, b] = await Promise.all([
        cache.remember("a", 60, load),
        cache.remember("b", 60, load),
      ]);
      expect(calls).toBe(2);
      expect(new Set([a, b])).toEqual(new Set([1, 2]));
    });

    it("rejects every waiter when the loader throws", async () => {
      const load = async () => {
        throw new Error("db down");
      };
      const results = await Promise.allSettled([
        cache.remember("k", 60, load),
        cache.remember("k", 60, load),
      ]);
      expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    });

    it("retries after a failed loader instead of caching the failure", async () => {
      // A transient error must not be latched: the next request should try again.
      let calls = 0;
      const load = async () => {
        calls++;
        if (calls === 1) throw new Error("transient");
        return "ok";
      };
      await expect(cache.remember("k", 60, load)).rejects.toThrow("transient");
      expect(await cache.remember("k", 60, load)).toBe("ok");
      expect(calls).toBe(2);
    });

    it("caches a null result rather than re-running the loader every time", async () => {
      let calls = 0;
      const load = async () => {
        calls++;
        return null;
      };
      expect(await cache.remember("k", 60, load)).toBeNull();
      expect(await cache.remember("k", 60, load)).toBeNull();
      expect(calls).toBe(1);
    });

    it("does not cache when given a non-positive ttl but still returns the value", async () => {
      let calls = 0;
      const load = async () => ++calls;
      expect(await cache.remember("k", 0, load)).toBe(1);
      expect(await cache.remember("k", 0, load)).toBe(2);
    });
  });

  describe("version-tagged keys", () => {
    it("invalidates a whole tag with one bump", async () => {
      // Redis has no cheap "delete everything matching feed:*" - KEYS blocks the
      // server and SCAN races writers. Embedding a version counter in the key
      // makes invalidation O(1) and lets the old entries expire on their own.
      let calls = 0;
      const load = async () => ++calls;
      expect(await cache.remember("home", 60, load, { tag: "feed" })).toBe(1);
      expect(await cache.remember("home", 60, load, { tag: "feed" })).toBe(1);
      await cache.bump("feed");
      expect(await cache.remember("home", 60, load, { tag: "feed" })).toBe(2);
    });

    it("leaves other tags untouched when one is bumped", async () => {
      let calls = 0;
      const load = async () => ++calls;
      await cache.remember("k", 60, load, { tag: "feed" });
      await cache.remember("k", 60, load, { tag: "profile" });
      await cache.bump("feed");
      // 'profile' still hits; only 'feed' re-loads.
      expect(await cache.remember("k", 60, load, { tag: "profile" })).toBe(2);
      expect(calls).toBe(2);
    });

    it("keeps untagged entries out of a tag bump", async () => {
      let calls = 0;
      const load = async () => ++calls;
      await cache.remember("k", 60, load);
      await cache.bump("feed");
      expect(await cache.remember("k", 60, load)).toBe(1);
    });
  });

  it("increments counters through the adapter", async () => {
    expect(await cache.incr("views:1")).toBe(1);
    expect(await cache.incr("views:1", 10)).toBe(11);
  });

  it("delivers JSON payloads over pub/sub", async () => {
    const seen: unknown[] = [];
    await cache.subscribe<{ id: number }>("riff:new", (m) => seen.push(m));
    await cache.publish("riff:new", { id: 9 });
    expect(seen).toEqual([{ id: 9 }]);
  });

  it("drops an unparseable pub/sub payload instead of throwing at the subscriber", async () => {
    const seen: unknown[] = [];
    await cache.subscribe("riff:new", (m) => seen.push(m));
    // Something else on the same Redis channel publishing non-JSON must not take
    // down our subscriber.
    await adapter.publish("riff:new", "not json{");
    expect(seen).toEqual([]);
  });
});
