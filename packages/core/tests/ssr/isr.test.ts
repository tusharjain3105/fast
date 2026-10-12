import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _clearISRCache,
  _isrCacheSize,
  DEFAULT_CACHE_MAX_ENTRIES,
  handleISRRequest,
  pageCacheKey,
  setISRCacheLimit,
} from "../../src/ssr/isr";

function counter(): { render: () => Promise<string>; count: () => number } {
  let n = 0;
  return {
    render: async () => `<p>v${++n}</p>`,
    count: () => n,
  };
}

// ---------------------------------------------------------------------------
// Task 2: revalidate
// ---------------------------------------------------------------------------
describe("handleISRRequest() — revalidate", () => {
  beforeEach(() => _clearISRCache());

  it("revalidate 0 — renders on every request and caches nothing", async () => {
    const page = counter();
    const first = await handleISRRequest("/zero", 0, page.render);
    const second = await handleISRRequest("/zero", 0, page.render);
    expect(page.count()).toBe(2);
    expect(first.html).toBe("<p>v1</p>");
    expect(second.html).toBe("<p>v2</p>");
    expect(second.cacheStatus).toBe("miss");
    expect(_isrCacheSize()).toBe(0);
  });

  it("revalidate 0 — sends no shared Cache-Control, like SSR", async () => {
    const result = await handleISRRequest("/zero", 0, async () => "<p>x</p>");
    expect(result.headers["Cache-Control"]).toBeUndefined();
    expect(result.headers["X-Fast-Cache"]).toBe("MISS");
  });

  it("a positive revalidate caches within the window", async () => {
    const page = counter();
    await handleISRRequest("/sixty", 60, page.render);
    const second = await handleISRRequest("/sixty", 60, page.render);
    expect(page.count()).toBe(1);
    expect(second.cacheStatus).toBe("hit");
  });
});

// ---------------------------------------------------------------------------
// Task 2: cache keys
// ---------------------------------------------------------------------------
describe("pageCacheKey() — path plus sorted query", () => {
  it("is the path alone when there is no query", () => {
    expect(pageCacheKey(new URL("http://x/search"))).toBe("/search");
    expect(pageCacheKey(new URL("http://x/search?"))).toBe("/search");
  });

  it("keeps different queries apart", () => {
    const a = pageCacheKey(new URL("http://x/search?q=a"));
    const b = pageCacheKey(new URL("http://x/search?q=b"));
    expect(a).not.toBe(b);
  });

  it("sorts parameters, so their order does not split the cache", () => {
    const one = pageCacheKey(new URL("http://x/search?b=2&a=1"));
    const two = pageCacheKey(new URL("http://x/search?a=1&b=2"));
    expect(one).toBe(two);
    expect(one).toBe("/search?a=1&b=2");
  });
});

// ---------------------------------------------------------------------------
// Task 2: LRU bound
// ---------------------------------------------------------------------------
describe("handleISRRequest() — LRU bound", () => {
  beforeEach(() => _clearISRCache());
  afterEach(() => setISRCacheLimit(DEFAULT_CACHE_MAX_ENTRIES));

  it("defaults to 1000 entries", () => {
    expect(DEFAULT_CACHE_MAX_ENTRIES).toBe(1000);
  });

  it("keeps at most the configured number of entries, evicting the least recently used", async () => {
    setISRCacheLimit(2);
    const page = counter();
    await handleISRRequest("/a", 60, page.render);
    await handleISRRequest("/b", 60, page.render);
    // Touch /a so /b is the least recently used.
    await handleISRRequest("/a", 60, page.render);
    await handleISRRequest("/c", 60, page.render);
    expect(_isrCacheSize()).toBe(2);
    expect(page.count()).toBe(3);

    expect((await handleISRRequest("/a", 60, page.render)).cacheStatus).toBe("hit");
    expect((await handleISRRequest("/b", 60, page.render)).cacheStatus).toBe("miss");
  });
});

// ---------------------------------------------------------------------------
// Task 3: headers
// ---------------------------------------------------------------------------
describe("handleISRRequest() — headers", () => {
  beforeEach(() => _clearISRCache());

  it("MISS, then HIT, with the mode's Cache-Control", async () => {
    const page = counter();
    const miss = await handleISRRequest("/h", 120, page.render);
    const hit = await handleISRRequest("/h", 120, page.render);
    expect(miss.headers["X-Fast-Cache"]).toBe("MISS");
    expect(hit.headers["X-Fast-Cache"]).toBe("HIT");
    expect(miss.headers["Cache-Control"]).toBe(
      "public, s-maxage=120, stale-while-revalidate=86400",
    );
    expect(hit.headers["Cache-Control"]).toBe("public, s-maxage=120, stale-while-revalidate=86400");
  });

  it("STALE once the window has passed", async () => {
    const page = counter();
    await handleISRRequest("/s", 0.01, page.render);
    await Bun.sleep(20);
    const stale = await handleISRRequest("/s", 0.01, page.render);
    expect(stale.headers["X-Fast-Cache"]).toBe("STALE");
  });
});

// ---------------------------------------------------------------------------
// Task 4: failures
// ---------------------------------------------------------------------------
describe("handleISRRequest() — failures", () => {
  beforeEach(() => _clearISRCache());

  it("a throwing first render propagates and caches nothing", async () => {
    const failing = async (): Promise<string> => {
      throw new Error("render failed");
    };
    await expect(handleISRRequest("/boom", 60, failing)).rejects.toThrow("render failed");
    expect(_isrCacheSize()).toBe(0);

    const page = counter();
    const next = await handleISRRequest("/boom", 60, page.render);
    expect(next.cacheStatus).toBe("miss");
    expect(next.html).toBe("<p>v1</p>");
  });

  it("a failed background regeneration keeps the stale copy and retries on the next request", async () => {
    let fail = false;
    let renders = 0;
    const render = async (): Promise<string> => {
      renders++;
      if (fail) throw new Error("regeneration failed");
      return `<p>v${renders}</p>`;
    };
    const originalError = console.error;
    console.error = () => {};
    try {
      await handleISRRequest("/regen", 0.01, render);
      await Bun.sleep(20);

      fail = true;
      const stale = await handleISRRequest("/regen", 0.01, render);
      expect(stale.cacheStatus).toBe("stale");
      expect(stale.html).toBe("<p>v1</p>");
      await Bun.sleep(5);
      expect(renders).toBe(2);

      // The stale copy is still served, and the failed attempt did not block a retry.
      const again = await handleISRRequest("/regen", 0.01, render);
      expect(again.html).toBe("<p>v1</p>");
      await Bun.sleep(5);
      expect(renders).toBe(3);

      fail = false;
      await handleISRRequest("/regen", 0.01, render);
      await Bun.sleep(5);
      const fresh = await handleISRRequest("/regen", 60, render);
      expect(fresh.html).toBe("<p>v4</p>");
    } finally {
      console.error = originalError;
    }
  });
});
