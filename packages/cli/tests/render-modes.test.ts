import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resetDynamicIds, Dynamic } from "../../core/src/dom/dynamic";
import { h } from "../../core/src/dom/h";
import { _setSSR } from "../../core/src/reactivity/env";
import { _clearISRCache } from "../../core/src/ssr/isr";
import { type CachedPage, type PageCaches, renderForMode } from "../src/render-modes";

// One map for static pages and PPR shells: each test exercises one mode.
function both(cache: Map<string, CachedPage>): PageCaches {
  return { pages: cache, shells: cache };
}

// ---------------------------------------------------------------------------
// Task 2: static caching
// ---------------------------------------------------------------------------
describe("renderForMode(): static", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("returns same HTML on repeated calls with the same cache key", async () => {
    const cache = new Map<string, CachedPage>();
    let callCount = 0;
    const factory = () => {
      callCount++;
      return h("div", null, String(callCount)) as Node;
    };

    const { content: html1 } = await renderForMode(factory, "static", {
      caches: both(cache),
      cacheKey: "/page",
    });
    const { content: html2 } = await renderForMode(factory, "static", {
      caches: both(cache),
      cacheKey: "/page",
    });

    expect(html1).toBe(html2);
    expect(callCount).toBe(1); // factory called only once — cache hit on second call
  });

  it("sets fromCache false on first call, true on subsequent calls", async () => {
    const cache = new Map<string, CachedPage>();
    const factory = () => h("p", null, "hello") as Node;

    const { fromCache: first } = await renderForMode(factory, "static", {
      caches: both(cache),
      cacheKey: "/page",
    });
    const { fromCache: second } = await renderForMode(factory, "static", {
      caches: both(cache),
      cacheKey: "/page",
    });

    expect(first).toBe(false);
    expect(second).toBe(true);
  });

  it("different cache keys render independently without cross-contamination", async () => {
    const cache = new Map<string, CachedPage>();

    await renderForMode(() => h("p", null, "page-a") as Node, "static", {
      caches: both(cache),
      cacheKey: "/a",
    });
    await renderForMode(() => h("p", null, "page-b") as Node, "static", {
      caches: both(cache),
      cacheKey: "/b",
    });

    expect(cache.size).toBe(2);
    expect(cache.get("/a")?.html).toContain("page-a");
    expect(cache.get("/b")?.html).toContain("page-b");
  });
});

// ---------------------------------------------------------------------------
// Task 3: PPR — shell + holes
// ---------------------------------------------------------------------------
describe("renderForMode(): ppr", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  it("shell segment contains data-dynamic-id marker and fallback content", async () => {
    const factory = () =>
      h(
        "div",
        null,
        h(
          Dynamic,
          { fallback: h("span", null, "Loading...") as Node },
          h("p", null, "Real content") as Node,
        ) as Node,
      ) as Node;

    const { content } = await renderForMode(factory, "ppr", {
      caches: both(new Map()),
      cacheKey: "/ppr",
    });

    // Shell (before the patch <script>) must have the marker and fallback
    const shellPart = content.split("<script>")[0];
    expect(shellPart).toContain("data-dynamic-id=");
    expect(shellPart).toContain("Loading...");
    // Real content must NOT appear in the shell
    expect(shellPart).not.toContain("Real content");
  });

  it("patch script embeds real hole content in the holes JSON", async () => {
    const factory = () =>
      h(
        "div",
        null,
        h(
          Dynamic,
          { fallback: h("span", null, "Loading...") as Node },
          h("p", null, "Real content") as Node,
        ) as Node,
      ) as Node;

    const { content } = await renderForMode(factory, "ppr", {
      caches: both(new Map()),
      cacheKey: "/ppr",
    });

    // The holes JSON (inside the <script>) must carry the real content
    expect(content).toContain("Real content");
  });

  it("static parts of the page appear in the shell before the patch script", async () => {
    const factory = () =>
      h(
        "div",
        null,
        h("h1", null, "Static Title") as Node,
        h(
          Dynamic,
          { fallback: h("span", null, "Spinner") as Node },
          h("section", null, "Dynamic Body") as Node,
        ) as Node,
      ) as Node;

    const { content } = await renderForMode(factory, "ppr", {
      caches: both(new Map()),
      cacheKey: "/ppr",
    });

    const shellPart = content.split("<script>")[0];
    expect(shellPart).toContain("Static Title");
  });

  it("fromCache is always false: holes are always fresh", async () => {
    const cache = new Map<string, CachedPage>();
    const factory = () =>
      h(
        "div",
        null,
        h(Dynamic, { fallback: h("span", null, "s") as Node }, h("p", null, "d") as Node) as Node,
      ) as Node;

    const { fromCache: first } = await renderForMode(factory, "ppr", {
      caches: both(cache),
      cacheKey: "/ppr",
    });
    const { fromCache: second } = await renderForMode(factory, "ppr", {
      caches: both(cache),
      cacheKey: "/ppr",
    });

    expect(first).toBe(false);
    expect(second).toBe(false);
  });

  it("shell is cached after first render and reused on subsequent requests", async () => {
    const cache = new Map<string, CachedPage>();
    let shellCounter = 0;

    // shellCounter increments at module scope (before Dynamic) — in shell mode
    // this code runs; we track it via a closure to confirm it only runs once.
    const factory = () => {
      shellCounter++;
      return h(
        "div",
        null,
        h("h1", null, `Shell-${shellCounter}`) as Node,
        h(
          Dynamic,
          { fallback: h("span", null, "Loading") as Node },
          h("p", null, "Real") as Node,
        ) as Node,
      ) as Node;
    };

    const { content: c1 } = await renderForMode(factory, "ppr", {
      caches: both(cache),
      cacheKey: "/ppr",
    });
    const shell1 = c1.split("<script>")[0];

    const { content: c2 } = await renderForMode(factory, "ppr", {
      caches: both(cache),
      cacheKey: "/ppr",
    });

    const shell2 = c2.split("<script>")[0];

    // Shell HTML must be identical across requests
    expect(shell1).toBe(shell2);
    // Shell counter should only have incremented for the shell render on the first request
    // (holes pass also calls factory but doesn't affect shell cache)
    expect(cache.has("/ppr")).toBe(true);
  });

  it("holes differ across requests when factory produces dynamic output", async () => {
    const cache = new Map<string, CachedPage>();
    let holeCounter = 0;

    const factory = () =>
      h(
        "div",
        null,
        h(
          Dynamic,
          { fallback: h("span", null, "Loading") as Node },
          h("p", null, `Hole-${++holeCounter}`) as Node,
        ) as Node,
      ) as Node;

    const { content: c1 } = await renderForMode(factory, "ppr", {
      caches: both(cache),
      cacheKey: "/ppr",
    });
    const { content: c2 } = await renderForMode(factory, "ppr", {
      caches: both(cache),
      cacheKey: "/ppr",
    });

    // Patch scripts should differ because hole content changed
    const script1 = c1.split("<script>")[1];
    const script2 = c2.split("<script>")[1];
    expect(script1).not.toBe(script2);
    expect(script1).toContain("Hole-");
    expect(script2).toContain("Hole-");
  });

  // PRD-103: the hydrated page adopts a hole once the script says it is in.
  it("patch script: patches the hole, marks it ready and tells the page", async () => {
    const factory = () =>
      h(
        "div",
        null,
        h(
          Dynamic,
          { fallback: h("span", null, "Loading") as Node },
          h("p", null, "Real") as Node,
        ) as Node,
      ) as Node;
    const { content } = await renderForMode(factory, "ppr", {
      caches: both(new Map()),
      cacheKey: "/ppr",
    });
    const script = /<script>([\s\S]*)<\/script>$/.exec(content)?.[1] ?? "";

    const attributes = new Map<string, string>([["data-dynamic-id", "d0"]]);
    const hole = {
      innerHTML: "<span>Loading</span>",
      getAttribute: (name: string) => attributes.get(name) ?? null,
      setAttribute: (name: string, value: string) => void attributes.set(name, value),
    };
    const dispatched: string[] = [];
    const fakeDocument = {
      getElementById: () => ({ querySelectorAll: () => [hole] }),
      dispatchEvent: (event: { type: string }) => void dispatched.push(event.type),
    };
    new Function("document", script)(fakeDocument);

    expect(hole.innerHTML).toBe("<p>Real</p>");
    expect(attributes.has("data-dynamic-ready")).toBe(true);
    expect(dispatched).toEqual(["fast:dynamic"]);
  });

  // PRD-163: a hole forged inside innerHTML content is the app's markup, not Fast's.
  it("patch script: skips a data-dynamic-id element inside innerHTML content", async () => {
    const factory = () =>
      h(
        "div",
        null,
        h(Dynamic, { fallback: h("span", null, "Loading") as Node }, h("p", null, "Real") as Node),
      ) as Node;
    const { content } = await renderForMode(factory, "ppr", {
      caches: both(new Map()),
      cacheKey: "/ppr-forged",
    });
    const script = /<script>([\s\S]*)<\/script>$/.exec(content)?.[1] ?? "";

    function element(trusted: boolean): {
      innerHTML: string;
      parentElement: { closest: (selector: string) => object | null };
      getAttribute: (name: string) => string | null;
      setAttribute: (name: string, value: string) => void;
    } {
      const attributes = new Map<string, string>([["data-dynamic-id", "d0"]]);
      return {
        innerHTML: "forged",
        parentElement: {
          closest: (selector: string) => (trusted && selector === "[data-fast-html]" ? {} : null),
        },
        getAttribute: (name) => attributes.get(name) ?? null,
        setAttribute: (name, value) => void attributes.set(name, value),
      };
    }
    const forged = element(true);
    const real = element(false);
    const fakeDocument = {
      getElementById: () => ({ querySelectorAll: () => [forged, real] }),
      dispatchEvent: () => undefined,
    };
    new Function("document", script)(fakeDocument);

    expect(forged.innerHTML).toBe("forged");
    expect(real.innerHTML).toBe("<p>Real</p>");
  });
});

// ---------------------------------------------------------------------------
// Task 4: ISR — stale-while-revalidate
// ---------------------------------------------------------------------------
describe("renderForMode(): isr", () => {
  beforeEach(() => {
    _clearISRCache();
    _setSSR(false);
  });
  afterEach(() => _setSSR(true));

  it("first request is a cache miss: fromCache false", async () => {
    const cache = new Map<string, CachedPage>();
    const factory = () => h("p", null, "isr-content") as Node;

    const { fromCache } = await renderForMode(factory, "isr", {
      caches: both(cache),
      cacheKey: "/isr",
      revalidate: 60,
    });

    expect(fromCache).toBe(false);
  });

  it("second request within revalidate window is a cache hit: fromCache true", async () => {
    const cache = new Map<string, CachedPage>();
    const factory = () => h("p", null, "isr-content") as Node;

    await renderForMode(factory, "isr", { caches: both(cache), cacheKey: "/isr", revalidate: 60 });
    const { fromCache } = await renderForMode(factory, "isr", {
      caches: both(cache),
      cacheKey: "/isr",
      revalidate: 60,
    });

    expect(fromCache).toBe(true);
  });

  it("cache hit returns the same HTML as the first render", async () => {
    const cache = new Map<string, CachedPage>();
    let counter = 0;
    const factory = () => h("p", null, `render-${++counter}`) as Node;

    const { content: html1 } = await renderForMode(factory, "isr", {
      caches: both(cache),
      cacheKey: "/isr",
      revalidate: 60,
    });
    const { content: html2 } = await renderForMode(factory, "isr", {
      caches: both(cache),
      cacheKey: "/isr",
      revalidate: 60,
    });

    expect(html1).toBe(html2);
  });

  it("stale request: returns old content immediately and triggers background regen", async () => {
    const cache = new Map<string, CachedPage>();
    let counter = 0;
    const factory = () => h("p", null, `render-${++counter}`) as Node;

    // Prime the cache with a 1ms revalidate window so it is stale almost at once.
    await renderForMode(factory, "isr", {
      caches: both(cache),
      cacheKey: "/isr",
      revalidate: 0.001,
    });

    await new Promise((r) => setTimeout(r, 5));

    // Stale path — cached content returned immediately (fromCache true; it IS from cache).
    const { content: staleHtml, fromCache } = await renderForMode(factory, "isr", {
      caches: both(cache),
      cacheKey: "/isr",
      revalidate: 0.001,
    });

    expect(staleHtml).toContain("render-1");
    expect(fromCache).toBe(true);
  });

  it("does not store anything in the staticCache map: ISR has its own cache", async () => {
    const cache = new Map<string, CachedPage>();
    const factory = () => h("p", null, "isr") as Node;

    await renderForMode(factory, "isr", { caches: both(cache), cacheKey: "/isr", revalidate: 60 });
    await renderForMode(factory, "isr", { caches: both(cache), cacheKey: "/isr", revalidate: 60 });

    expect(cache.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 6: SSR — factory re-invoked every call
// ---------------------------------------------------------------------------
describe("renderForMode(): ssr", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("re-invokes the factory on every call: HTML differs", async () => {
    const cache = new Map<string, CachedPage>();
    let counter = 0;
    const factory = () => {
      counter++;
      return h("div", null, String(counter)) as Node;
    };

    const { content: html1 } = await renderForMode(factory, "ssr", {
      caches: both(cache),
      cacheKey: "/page",
    });
    const { content: html2 } = await renderForMode(factory, "ssr", {
      caches: both(cache),
      cacheKey: "/page",
    });

    expect(html1).not.toBe(html2);
    expect(counter).toBe(2); // factory called twice
  });

  it("fromCache is always false", async () => {
    const cache = new Map<string, CachedPage>();
    const factory = () => h("p", null, "ssr") as Node;

    const { fromCache: first } = await renderForMode(factory, "ssr", {
      caches: both(cache),
      cacheKey: "/page",
    });
    const { fromCache: second } = await renderForMode(factory, "ssr", {
      caches: both(cache),
      cacheKey: "/page",
    });

    expect(first).toBe(false);
    expect(second).toBe(false);
  });

  it("does not pollute the static cache even when called with the same key", async () => {
    const cache = new Map<string, CachedPage>();
    const factory = () => h("p", null, "ssr") as Node;

    await renderForMode(factory, "ssr", { caches: both(cache), cacheKey: "/page" });
    await renderForMode(factory, "ssr", { caches: both(cache), cacheKey: "/page" });

    expect(cache.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// PRD-125 task 3: the title is resolved with the render and cached with it
// ---------------------------------------------------------------------------
describe("renderForMode(): title", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearISRCache();
  });
  afterEach(() => _setSSR(true));

  for (const mode of ["static", "isr", "ppr", "ssr"] as const) {
    it(`${mode}: resolves the title from the loader data and keeps it on a hit`, async () => {
      const cache = new Map<string, CachedPage>();
      let loads = 0;
      let titles = 0;
      const options = {
        caches: both(cache),
        cacheKey: `/title-${mode}`,
        revalidate: 60,
        load: async () => ({ kind: "data" as const, data: { name: `n${++loads}` } }),
        title: (data: unknown) => {
          titles++;
          return `Post ${(data as { name: string }).name}`;
        },
      };
      const first = await renderForMode(() => h("p", null, "x") as Node, mode, options);
      const second = await renderForMode(() => h("p", null, "x") as Node, mode, options);
      expect(first.title).toBe("Post n1");
      if (mode === "ssr") {
        expect(second.title).toBe("Post n2");
        expect(titles).toBe(2);
      } else {
        expect(second.title).toBe("Post n1");
        expect(titles).toBe(1);
      }
    });
  }

  it("no title option: the result carries no title", async () => {
    const result = await renderForMode(() => h("p", null, "x") as Node, "ssr", {
      caches: both(new Map()),
      cacheKey: "/none",
    });
    expect(result.title).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// PRD-127 task 1: description and image are resolved with the render and cached with it
// ---------------------------------------------------------------------------
describe("renderForMode(): seo", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearISRCache();
  });
  afterEach(() => _setSSR(true));

  for (const mode of ["static", "isr", "ppr", "ssr"] as const) {
    it(`${mode}: resolves the seo values from the loader data and keeps them on a hit`, async () => {
      const cache = new Map<string, CachedPage>();
      let loads = 0;
      let resolved = 0;
      const options = {
        caches: both(cache),
        cacheKey: `/seo-${mode}`,
        revalidate: 60,
        load: async () => ({ kind: "data" as const, data: { name: `n${++loads}` } }),
        seo: (data: unknown) => {
          resolved++;
          return { description: `About ${(data as { name: string }).name}` };
        },
      };
      const first = await renderForMode(() => h("p", null, "x") as Node, mode, options);
      const second = await renderForMode(() => h("p", null, "x") as Node, mode, options);
      expect(first.seo).toEqual({ description: "About n1" });
      if (mode === "ssr") {
        expect(second.seo).toEqual({ description: "About n2" });
        expect(resolved).toBe(2);
      } else {
        expect(second.seo).toEqual({ description: "About n1" });
        expect(resolved).toBe(1);
      }
    });
  }

  it("no seo option: the result carries no seo values", async () => {
    const result = await renderForMode(() => h("p", null, "x") as Node, "ssr", {
      caches: both(new Map()),
      cacheKey: "/no-seo",
    });
    expect(result.seo).toBeUndefined();
  });
});
