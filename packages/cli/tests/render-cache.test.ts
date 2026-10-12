import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resetDynamicIds, Dynamic } from "../../core/src/dom/dynamic";
import { h } from "../../core/src/dom/h";
import { _setSSR } from "../../core/src/reactivity/env";
import { _clearISRCache, DEFAULT_CACHE_MAX_ENTRIES } from "../../core/src/ssr/isr";
import {
  type CachedPage,
  type DevRenderMode,
  type PageLoad,
  privateIfCookie,
  readCacheConfig,
  renderForMode,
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

async function render(
  mode: DevRenderMode,
  cache: Map<string, CachedPage>,
  probe: LoaderProbe,
  key = "/p",
  revalidate = 60,
): Promise<Awaited<ReturnType<typeof renderForMode>>> {
  return renderForMode(page, mode, cache, key, undefined, 0, revalidate, probe.state, probe.load);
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
      const cache = new Map<string, CachedPage>();
      const probe = loaderProbe();
      const first = await render(mode, cache, probe);
      const second = await render(mode, cache, probe);

      expect(probe.calls()).toBe(1);
      expect(second.fromCache).toBe(true);
      expect(second.content).toBe(first.content);
      expect(second.content).toContain('loaded {"n":1}');
      expect(second.content).toContain('"fast:loader"');
    });
  }

  it("ppr — a shell hit does not run the loader, and the holes render from the cached data", async () => {
    const cache = new Map<string, CachedPage>();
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

    await renderForMode(pprPage, "ppr", cache, "/p", undefined, 0, 60, probe.state, probe.load);
    const second = await renderForMode(
      pprPage,
      "ppr",
      cache,
      "/p",
      undefined,
      0,
      60,
      probe.state,
      probe.load,
    );

    expect(probe.calls()).toBe(1);
    expect(second.content).toContain('hole {\\"n\\":1}');
    expect(second.content).toContain('"fast:loader"');
  });

  it("ssr — the loader runs on every request", async () => {
    const cache = new Map<string, CachedPage>();
    const probe = loaderProbe();
    await render("ssr", cache, probe);
    const second = await render("ssr", cache, probe);
    expect(probe.calls()).toBe(2);
    expect(second.content).toContain('loaded {"n":2}');
  });

  it("isr with revalidate 0 — the loader runs on every request", async () => {
    const cache = new Map<string, CachedPage>();
    const probe = loaderProbe();
    await render("isr", cache, probe, "/p", 0);
    await render("isr", cache, probe, "/p", 0);
    expect(probe.calls()).toBe(2);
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
    const cache = new Map<string, CachedPage>();
    const probe = loaderProbe();
    const miss = await render("static", cache, probe);
    const hit = await render("static", cache, probe);
    expect(miss.headers["X-Fast-Cache"]).toBe("MISS");
    expect(hit.headers["X-Fast-Cache"]).toBe("HIT");
    expect(hit.headers["Cache-Control"]).toBe(STATIC_CACHE_CONTROL);
    expect(STATIC_CACHE_CONTROL).toBe("public, max-age=0, must-revalidate");
  });

  it("isr — MISS, HIT, then STALE, with s-maxage from revalidate", async () => {
    const cache = new Map<string, CachedPage>();
    const probe = loaderProbe();
    const miss = await render("isr", cache, probe, "/p", 0.01);
    const hit = await render("isr", cache, probe, "/p", 0.01);
    await Bun.sleep(20);
    const stale = await render("isr", cache, probe, "/p", 0.01);
    expect(miss.headers["X-Fast-Cache"]).toBe("MISS");
    expect(hit.headers["X-Fast-Cache"]).toBe("HIT");
    expect(stale.headers["X-Fast-Cache"]).toBe("STALE");
    expect(miss.headers["Cache-Control"]).toBe("public, s-maxage=1, stale-while-revalidate=86400");
  });

  it("ssr — no cache headers", async () => {
    const result = await render("ssr", new Map(), loaderProbe());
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
      const cache = new Map<string, CachedPage>();
      let fail = true;
      let renders = 0;
      const flaky = (): Node => {
        renders++;
        if (fail) throw new Error("render failed");
        return h("p", null, "ok") as Node;
      };
      await expect(renderForMode(flaky, mode, cache, "/f")).rejects.toThrow("render failed");
      expect(cache.size).toBe(0);
      fail = false;
      const next = await renderForMode(flaky, mode, cache, "/f");
      expect(next.content).toContain("ok");
      expect(renders).toBeGreaterThan(1);
    });

    it(`${mode} — a throwing loader propagates and caches nothing`, async () => {
      const cache = new Map<string, CachedPage>();
      let fail = true;
      const load = async (): Promise<PageLoad> => {
        if (fail) throw new Error("loader failed");
        return { kind: "data", data: "fine" };
      };
      await expect(
        renderForMode(page, mode, cache, "/l", undefined, 0, 60, {}, load),
      ).rejects.toThrow("loader failed");
      expect(cache.size).toBe(0);
      fail = false;
      const next = await renderForMode(page, mode, cache, "/l", undefined, 0, 60, {}, load);
      expect(next.content).toContain("loaded");
      expect(next.headers["X-Fast-Cache"]).toBe("MISS");
    });

    it(`${mode} — a loader that answers with a Response is returned, not rendered or cached`, async () => {
      const cache = new Map<string, CachedPage>();
      const redirect = new Response(null, { status: 302, headers: { Location: "/login" } });
      const probe = loaderProbe(redirect);
      const result = await render(mode, cache, probe, "/a");
      expect(result.answer).toBe(redirect);
      expect(cache.size).toBe(0);
      const again = await render(mode, cache, probe, "/a");
      expect(again.answer).toBe(redirect);
      expect(probe.calls()).toBe(2);
    });
  }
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
