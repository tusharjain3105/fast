import { beforeEach, describe, expect, it } from "bun:test";

import { MemoryAdapter } from "../src/adapters/memory";

describe("MemoryAdapter", () => {
  let a: MemoryAdapter;
  beforeEach(() => {
    a = new MemoryAdapter({ maxEntries: 4 });
  });

  it("returns undefined for a key that was never set", async () => {
    expect(await a.get("nope")).toBeUndefined();
  });

  it("round-trips a stored string", async () => {
    await a.set("k", "v");
    expect(await a.get("k")).toBe("v");
  });

  it("distinguishes a stored empty string from a miss", async () => {
    // The classic cache bug: falsy-but-present must not read as absent.
    await a.set("k", "");
    expect(await a.get("k")).toBe("");
    expect(await a.get("other")).toBeUndefined();
  });

  it("expires a key once its ttl has elapsed", async () => {
    let now = 1_000_000;
    const clock = new MemoryAdapter({ maxEntries: 4, now: () => now });
    await clock.set("k", "v", 10);
    now += 9_999;
    expect(await clock.get("k")).toBe("v");
    now += 2;
    expect(await clock.get("k")).toBeUndefined();
  });

  it("treats a non-positive ttl as do-not-store", async () => {
    // A caller computing `ttl = deadline - now` can legitimately arrive at 0 or
    // negative. Storing that would cache forever, which is the opposite of intent.
    await a.set("k", "v", 0);
    expect(await a.get("k")).toBeUndefined();
    await a.set("k2", "v", -5);
    expect(await a.get("k2")).toBeUndefined();
  });

  it("stores without expiry when ttl is omitted", async () => {
    let now = 0;
    const clock = new MemoryAdapter({ maxEntries: 4, now: () => now });
    await clock.set("k", "v");
    now += 10 ** 9;
    expect(await clock.get("k")).toBe("v");
  });

  it("evicts the least recently used entry past maxEntries", async () => {
    await a.set("a", "1");
    await a.set("b", "2");
    await a.set("c", "3");
    await a.set("d", "4");
    await a.get("a"); // 'a' is now the most recently used; 'b' is the oldest
    await a.set("e", "5");
    expect(await a.get("b")).toBeUndefined();
    expect(await a.get("a")).toBe("1");
    expect(await a.get("e")).toBe("5");
  });

  it("counts an overwrite as a use rather than a new entry", async () => {
    await a.set("a", "1");
    await a.set("b", "2");
    await a.set("c", "3");
    await a.set("d", "4");
    await a.set("a", "1b");
    expect(a.size).toBe(4);
    expect(await a.get("a")).toBe("1b");
  });

  it("deletes keys and reports how many existed", async () => {
    await a.set("a", "1");
    await a.set("b", "2");
    expect(await a.del("a", "b", "missing")).toBe(2);
    expect(await a.get("a")).toBeUndefined();
  });

  it("starts incrBy from zero on a missing key", async () => {
    expect(await a.incrBy("hits", 1)).toBe(1);
    expect(await a.incrBy("hits", 4)).toBe(5);
  });

  it("does not resurrect an expired counter", async () => {
    let now = 0;
    const clock = new MemoryAdapter({ maxEntries: 4, now: () => now });
    await clock.incrBy("hits", 3);
    await clock.expire("hits", 1);
    now += 1_001;
    expect(await clock.incrBy("hits", 1)).toBe(1);
  });

  it("mget preserves position, using undefined for misses", async () => {
    await a.set("a", "1");
    await a.set("c", "3");
    expect(await a.mget(["a", "b", "c"])).toEqual(["1", undefined, "3"]);
  });

  it("delivers published messages to subscribers", async () => {
    const seen: string[] = [];
    await a.subscribe("room", (m) => seen.push(m));
    await a.publish("room", "hello");
    expect(seen).toEqual(["hello"]);
  });

  it("does not deliver messages from a different channel", async () => {
    const seen: string[] = [];
    await a.subscribe("room", (m) => seen.push(m));
    await a.publish("other", "hello");
    expect(seen).toEqual([]);
  });

  it("stops delivering after unsubscribe", async () => {
    const seen: string[] = [];
    const off = await a.subscribe("room", (m) => seen.push(m));
    await a.publish("room", "one");
    await off();
    await a.publish("room", "two");
    expect(seen).toEqual(["one"]);
  });

  it("keeps delivering to remaining subscribers when one throws", async () => {
    // One bad SSE connection must not silently stop the fanout to everyone else.
    const seen: string[] = [];
    await a.subscribe("room", () => {
      throw new Error("subscriber blew up");
    });
    await a.subscribe("room", (m) => seen.push(m));
    await a.publish("room", "hello");
    expect(seen).toEqual(["hello"]);
  });
});
