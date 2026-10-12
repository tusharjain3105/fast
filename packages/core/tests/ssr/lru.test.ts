import { describe, expect, it } from "bun:test";

import { createLruCache } from "../../src/ssr/lru";

// ---------------------------------------------------------------------------
// Task 2: LRU bound
// ---------------------------------------------------------------------------
describe("createLruCache() — bound and recency", () => {
  it("keeps at most maxEntries, evicting the oldest", () => {
    const cache = createLruCache<string>(2);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.set("c", "3");
    expect(cache.size).toBe(2);
    expect(cache.has("a")).toBe(false);
    expect(cache.get("b")).toBe("2");
    expect(cache.get("c")).toBe("3");
  });

  it("get marks an entry as recently used, so it survives the next eviction", () => {
    const cache = createLruCache<string>(2);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.get("a");
    cache.set("c", "3");
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
  });

  it("set on an existing key refreshes it without growing the cache", () => {
    const cache = createLruCache<string>(2);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.set("a", "1b");
    cache.set("c", "3");
    expect(cache.size).toBe(2);
    expect(cache.get("a")).toBe("1b");
    expect(cache.has("b")).toBe(false);
  });

  it("setMaxEntries shrinks the cache to the new bound", () => {
    const cache = createLruCache<string>(3);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.set("c", "3");
    cache.setMaxEntries(1);
    expect(cache.size).toBe(1);
    expect(cache.has("c")).toBe(true);
  });

  it("delete and clear remove entries", () => {
    const cache = createLruCache<string>(3);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.delete("a");
    expect(cache.has("a")).toBe(false);
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it("refuses a bound that is not a positive integer", () => {
    expect(() => createLruCache<string>(0)).toThrow();
    expect(() => createLruCache<string>(1.5)).toThrow();
    expect(() => createLruCache<string>(Number.NaN)).toThrow();
  });
});
