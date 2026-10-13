import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resetDynamicIds, Dynamic } from "../../core/src/dom/dynamic";
import { h } from "../../core/src/dom/h";
import { _setSSR } from "../../core/src/reactivity/env";
import { _clearISRCache, DEFAULT_CACHE_MAX_ENTRIES } from "../../core/src/ssr/isr";
import { createLruCache } from "../../core/src/ssr/lru";
import {
  type CachedPage,
  type DevRenderMode,
  type FillTracker,
  type PageCaches,
  type PageLoad,
  privateIfCookie,
  readCacheConfig,
  readFillOrigin,
  renderForMode,
  type RenderResult,
  STATIC_CACHE_CONTROL,
} from "../src/render-modes";

interface LoaderProbe {
  load: () => Promise<PageLoad>;
  calls: () => number;
  state: Record<string, unknown>;
}

// A loader that counts its calls and records its data in the hydration state,
// the way the server's loader closure does.
function loaderProbe(answer?: Response): LoaderProbe {
  let calls = 0;
  const state: Record<string, unknown> = {};
  return {
    state,
    calls: () => calls,
    load: async () => {
      calls++;
      if (answer !== undefined) return { kind: "answer", response: answer };
      const data = { n: calls };
      state["fast:loader"] = { href: "/p", data };
      return { kind: "data", data };
    },
  };
}

function page(data: unknown): Node {
  return h("p", null, `loaded ${JSON.stringify(data)}`) as Node;
}

function caches(): PageCaches & {
  pages: Map<string, CachedPage>;
  shells: Map<string, CachedPage>;
} {
  return { pages: new Map(), shells: new Map() };
}

function cachedCount(c: {
  pages: Map<string, CachedPage>;
  shells: Map<string, CachedPage>;
}): number {
  return c.pages.size + c.shells.size;
}

async function render(
  mode: DevRenderMode,
  c: PageCaches,
  probe: LoaderProbe,
  key = "/p",
  revalidate = 60,
): Promise<RenderResult> {
  return renderForMode(page, mode, {
    caches: c,
    cacheKey: key,
    revalidate,
    hydrationState: probe.state,
    load: probe.load,
  });
}

// ---------------------------------------------------------------------------
// Task 1: the loader is part of the cached unit
// ---------------------------------------------------------------------------
describe("renderForMode() — loader on a cache hit", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearISRCache();
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  for (const mode of ["static", "isr"] as const) {
    it(`${mode} — a hit runs neither the loader nor the render, and still carries the data`, async () => {
      const c = caches();
      const probe = loaderProbe();
      const first = await render(mode, c, probe);
      const second = await render(mode, c, probe);

      expect(probe.calls()).toBe(1);
      expect(second.fromCache).toBe(true);
      expect(second.content).toBe(first.content);
      expect(second.content).toContain('loaded {"n":1}');
      expect(second.content).toContain('"fast:loader"');
    });
  }

  it("ppr — a shell hit does not run the loader, and the holes render from the cached data", async () => {
    const c = caches();
    const probe = loaderProbe();
    const pprPage = (data: unknown): Node =>
      h(
        "div",
        null,
        h(
          Dynamic,
          { fallback: h("span", null, "wait") as Node },
          h("p", null, `hole ${JSON.stringify(data)}`) as Node,
        ) as Node,
      ) as Node;
    const options = { caches: c, cacheKey: "/p", hydrationState: probe.state, load: probe.load };

    await renderForMode(pprPage, "ppr", options);
    const second = await renderForMode(pprPage, "ppr", options);

    expect(probe.calls()).toBe(1);
    expect(second.content).toContain('hole {\\"n\\":1}');
    expect(second.content).toContain('"fast:loader"');
  });

  it("ssr — the loader runs on every request", async () => {
    const c = caches();
    const probe = loaderProbe();
    await render("ssr", c, probe);
    const second = await render("ssr", c, probe);
    expect(probe.calls()).toBe(2);
    expect(second.content).toContain('loaded {"n":2}');
  });

  it("isr with revalidate 0 — the loader runs on every request", async () => {
    const c = caches();
    const probe = loaderProbe();
    await render("isr", c, probe, "/p", 0);
    await render("isr", c, probe, "/p", 0);
    expect(probe.calls()).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Review fix 1 and 2: a fill that read the request is never cached
// ---------------------------------------------------------------------------
describe("renderForMode() — a fill that reads the request", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearISRCache();
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  // Stands in for the server's tracker: the fill reads whatever `reads` says.
  function fakeTracker(reads: () => readonly string[]): {
    track: () => FillTracker;
    inside: () => boolean;
    sealed: () => number;
  } {
    let depth = 0;
    let sealed = 0;
    return {
      inside: () => depth > 0,
      sealed: () => sealed,
      track: () => ({
        run: async <T>(fn: () => Promise<T>): Promise<T> => {
          depth++;
          try {
            return await fn();
          } finally {
            depth--;
          }
        },
        reads,
        seal: () => {
          sealed++;
        },
      }),
    };
  }

  function userLoader(currentUser: () => string): {
    load: () => Promise<PageLoad>;
    calls: () => number;
  } {
    let calls = 0;
    return {
      calls: () => calls,
      load: async () => {
        calls++;
        return { kind: "data", data: { user: currentUser() } };
      },
    };
  }

  for (const mode of ["static", "isr", "ppr"] as const) {
    it(`${mode} — served as BYPASS, private, no-store, and never cached`, async () => {
      const c = caches();
      let user = "ada";
      const loader = userLoader(() => user);
      const seen: Array<{ reads: readonly string[]; phase: string }> = [];
      const options = {
        caches: c,
        cacheKey: "/me",
        load: loader.load,
        track: fakeTracker(() => ['header "cookie"']).track,
        onRequestRead: (reads: readonly string[], phase: string) => seen.push({ reads, phase }),
      };

      const first = await renderForMode(page, mode, options);
      user = "grace";
      const second = await renderForMode(page, mode, options);

      expect(first.headers).toEqual({
        "Cache-Control": "private, no-store",
        "X-Fast-Cache": "BYPASS",
      });
      expect(second.headers["X-Fast-Cache"]).toBe("BYPASS");
      expect(second.content).toContain("grace");
      expect(second.content).not.toContain("ada");
      expect(loader.calls()).toBe(2);
      expect(cachedCount(c)).toBe(0);
      expect(seen[0]).toEqual({ reads: ['header "cookie"'], phase: "fill" });
    });

    it(`${mode} — the fill's loader and render run inside the tracker, which is sealed after`, async () => {
      const c = caches();
      const tracker = fakeTracker(() => []);
      let loadedInside = false;
      let renderedInside = false;
      const load = async (): Promise<PageLoad> => {
        loadedInside = tracker.inside();
        return { kind: "data", data: 1 };
      };
      const probePage = (): Node => {
        renderedInside ||= tracker.inside();
        return h("p", null, "x") as Node;
      };
      const result = await renderForMode(probePage, mode, {
        caches: c,
        cacheKey: "/t",
        load,
        track: tracker.track,
      });
      expect(result.headers["X-Fast-Cache"]).toBe("MISS");
      expect(loadedInside).toBe(true);
      expect(renderedInside).toBe(true);
      expect(tracker.sealed()).toBe(1);
    });
  }

  it("ppr — a hole fed by a cookie-reading loader never shows one user's data to another", async () => {
    const c = caches();
    let user = "user-a";
    const loader = userLoader(() => user);
    const holePage = (data: unknown): Node =>
      h(
        "div",
        null,
        h("h1", null, "shared shell") as Node,
        h(
          Dynamic,
          { fallback: h("span", null, "wait") as Node },
          h("p", null, `hello ${(data as { user: string }).user}`) as Node,
        ) as Node,
      ) as Node;
    const options = {
      caches: c,
      cacheKey: "/ppr",
      load: loader.load,
      track: fakeTracker(() => ['header "cookie"']).track,
    };

    const forA = await renderForMode(holePage, "ppr", options);
    user = "user-b";
    const forB = await renderForMode(holePage, "ppr", options);

    expect(forA.content).toContain("hello user-a");
    expect(forB.content).toContain("hello user-b");
    expect(forB.content).not.toContain("user-a");
  });

  it("isr — a regeneration that reads the request drops the entry and reports it", async () => {
    const c = caches();
    let reads: readonly string[] = [];
    let calls = 0;
    const load = async (): Promise<PageLoad> => {
      calls++;
      return { kind: "data", data: { n: calls } };
    };
    const phases: string[] = [];
    const options = {
      caches: c,
      cacheKey: "/r",
      revalidate: 0.01,
      load,
      track: fakeTracker(() => reads).track,
      onRequestRead: (_reads: readonly string[], phase: string) => phases.push(phase),
    };

    await renderForMode(page, "isr", options);
    await Bun.sleep(20);
    reads = ["session"];
    const stale = await renderForMode(page, "isr", options);
    await Bun.sleep(10);
    const after = await renderForMode(page, "isr", options);

    expect(stale.headers["X-Fast-Cache"]).toBe("STALE");
    expect(phases).toContain("regeneration");
    expect(after.headers["X-Fast-Cache"]).toBe("BYPASS");
    expect(after.content).toContain('loaded {"n":3}');
  });
});

// ---------------------------------------------------------------------------
// Task 3: response headers
// ---------------------------------------------------------------------------
describe("renderForMode() — cache headers", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearISRCache();
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  it("static — MISS then HIT, with the static Cache-Control", async () => {
    const c = caches();
    const probe = loaderProbe();
    const miss = await render("static", c, probe);
    const hit = await render("static", c, probe);
    expect(miss.headers["X-Fast-Cache"]).toBe("MISS");
    expect(hit.headers["X-Fast-Cache"]).toBe("HIT");
    expect(hit.headers["Cache-Control"]).toBe(STATIC_CACHE_CONTROL);
    expect(STATIC_CACHE_CONTROL).toBe("public, max-age=0, must-revalidate");
  });

  it("isr — MISS, HIT, then STALE, with s-maxage from revalidate", async () => {
    const c = caches();
    const probe = loaderProbe();
    const miss = await render("isr", c, probe, "/p", 0.01);
    const hit = await render("isr", c, probe, "/p", 0.01);
    await Bun.sleep(20);
    const stale = await render("isr", c, probe, "/p", 0.01);
    expect(miss.headers["X-Fast-Cache"]).toBe("MISS");
    expect(hit.headers["X-Fast-Cache"]).toBe("HIT");
    expect(stale.headers["X-Fast-Cache"]).toBe("STALE");
    expect(miss.headers["Cache-Control"]).toBe("public, s-maxage=1, stale-while-revalidate=86400");
  });

  it("ssr — no cache headers", async () => {
    const result = await render("ssr", caches(), loaderProbe());
    expect(result.headers).toEqual({});
  });
});

describe("privateIfCookie() — Set-Cookie on a cacheable response", () => {
  it("a public response that sets a cookie becomes private, no-store", () => {
    const response = new Response("x", {
      status: 200,
      headers: {
        "Cache-Control": STATIC_CACHE_CONTROL,
        "Set-Cookie": "sid=1; Path=/",
        "X-Fast-Cache": "HIT",
      },
    });
    const out = privateIfCookie(response);
    expect(out.headers.get("cache-control")).toBe("private, no-store");
    expect(out.headers.get("set-cookie")).toBe("sid=1; Path=/");
    expect(out.headers.get("x-fast-cache")).toBe("HIT");
    expect(out.status).toBe(200);
  });

  it("a public response without a cookie is left alone", () => {
    const response = new Response("x", { headers: { "Cache-Control": STATIC_CACHE_CONTROL } });
    expect(privateIfCookie(response)).toBe(response);
  });

  it("a response with a cookie and no shared Cache-Control is left alone", () => {
    const response = new Response("x", { headers: { "Set-Cookie": "sid=1" } });
    expect(privateIfCookie(response)).toBe(response);
  });
});

// ---------------------------------------------------------------------------
// Task 4: failures are never cached
// ---------------------------------------------------------------------------
describe("renderForMode() — failures", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearISRCache();
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  for (const mode of ["static", "isr", "ppr"] as const) {
    it(`${mode} — a throwing render propagates and the next request renders again`, async () => {
      const c = caches();
      let fail = true;
      let renders = 0;
      const flaky = (): Node => {
        renders++;
        if (fail) throw new Error("render failed");
        return h("p", null, "ok") as Node;
      };
      await expect(renderForMode(flaky, mode, { caches: c, cacheKey: "/f" })).rejects.toThrow(
        "render failed",
      );
      expect(cachedCount(c)).toBe(0);
      fail = false;
      const next = await renderForMode(flaky, mode, { caches: c, cacheKey: "/f" });
      expect(next.content).toContain("ok");
      expect(renders).toBeGreaterThan(1);
    });

    it(`${mode} — a throwing loader propagates and caches nothing`, async () => {
      const c = caches();
      let fail = true;
      const load = async (): Promise<PageLoad> => {
        if (fail) throw new Error("loader failed");
        return { kind: "data", data: "fine" };
      };
      const options = { caches: c, cacheKey: "/l", load };
      await expect(renderForMode(page, mode, options)).rejects.toThrow("loader failed");
      expect(cachedCount(c)).toBe(0);
      fail = false;
      const next = await renderForMode(page, mode, options);
      expect(next.content).toContain("loaded");
      expect(next.headers["X-Fast-Cache"]).toBe("MISS");
    });

    it(`${mode} — a loader that answers with a Response is returned, not rendered or cached`, async () => {
      const c = caches();
      const redirect = new Response(null, { status: 302, headers: { Location: "/login" } });
      const probe = loaderProbe(redirect);
      const result = await render(mode, c, probe, "/a");
      expect(result.answer).toBe(redirect);
      expect(cachedCount(c)).toBe(0);
      const again = await render(mode, c, probe, "/a");
      expect(again.answer).toBe(redirect);
      expect(probe.calls()).toBe(2);
    });
  }

  it("isr — a regeneration whose loader returns 404 drops the entry, and the next request gets the 404", async () => {
    const c = caches();
    let gone = false;
    const notFound = new Response("Not Found", { status: 404 });
    const load = async (): Promise<PageLoad> =>
      gone ? { kind: "answer", response: notFound } : { kind: "data", data: "here" };
    const options = { caches: c, cacheKey: "/post", revalidate: 0.01, load };

    await renderForMode(page, "isr", options);
    await Bun.sleep(20);
    gone = true;
    const stale = await renderForMode(page, "isr", options);
    expect(stale.content).toContain("here");
    await Bun.sleep(10);
    const next = await renderForMode(page, "isr", options);
    expect(next.answer?.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Review fix 10: static pages and PPR shells are bounded apart
// ---------------------------------------------------------------------------
describe("renderForMode() — static and PPR bounds", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  it("each cache keeps its own bound, so PPR shells do not evict static pages", async () => {
    const pages = createLruCache<CachedPage>(2);
    const shells = createLruCache<CachedPage>(2);
    const c = { pages, shells };
    for (const key of ["/s1", "/s2"]) {
      await renderForMode(page, "static", { caches: c, cacheKey: key });
    }
    for (const key of ["/p1", "/p2", "/p3"]) {
      await renderForMode(page, "ppr", { caches: c, cacheKey: key });
    }
    expect(pages.size).toBe(2);
    expect(pages.has("/s1")).toBe(true);
    expect(shells.size).toBe(2);
    expect(shells.has("/p1")).toBe(false);

    await renderForMode(page, "static", { caches: c, cacheKey: "/s3" });
    expect(pages.has("/s1")).toBe(false);
    expect(pages.size).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Task 2: cache.maxEntries
// ---------------------------------------------------------------------------
describe("readCacheConfig() — cache.maxEntries", () => {
  it("defaults when the block or the field is absent", () => {
    expect(readCacheConfig(undefined, DEFAULT_CACHE_MAX_ENTRIES)).toEqual({ maxEntries: 1000 });
    expect(readCacheConfig({}, DEFAULT_CACHE_MAX_ENTRIES)).toEqual({ maxEntries: 1000 });
  });

  it("reads a positive integer", () => {
    expect(readCacheConfig({ maxEntries: 5 }, DEFAULT_CACHE_MAX_ENTRIES)).toEqual({
      maxEntries: 5,
    });
  });

  it("refuses anything else", () => {
    expect(() => readCacheConfig({ maxEntries: 0 }, 1000)).toThrow("cache.maxEntries");
    expect(() => readCacheConfig({ maxEntries: "10" }, 1000)).toThrow("cache.maxEntries");
    expect(() => readCacheConfig(42, 1000)).toThrow("cache must be an object");
  });
});

describe("readFillOrigin() — server.origin", () => {
  it("is http://localhost when the block or the field is absent", () => {
    expect(readFillOrigin(undefined)).toBe("http://localhost");
    expect(readFillOrigin({})).toBe("http://localhost");
  });

  it("reads an http or https URL down to its origin", () => {
    expect(readFillOrigin({ origin: "https://example.com" })).toBe("https://example.com");
    expect(readFillOrigin({ origin: "http://example.com:8080/app/" })).toBe(
      "http://example.com:8080",
    );
  });

  it("refuses anything else", () => {
    expect(() => readFillOrigin({ origin: "example.com" })).toThrow("server.origin");
    expect(() => readFillOrigin({ origin: "ftp://example.com" })).toThrow("server.origin");
    expect(() => readFillOrigin({ origin: 42 })).toThrow("server.origin");
    expect(() => readFillOrigin("https://example.com")).toThrow("server must be an object");
  });
});
