import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { join } from "node:path";
import { _resetDynamicIds, Dynamic } from "../../core/src/dom/dynamic";
import { h } from "../../core/src/dom/h";
import { _setSSR } from "../../core/src/reactivity/env";
import { _clearISRCache } from "../../core/src/ssr/isr";
import { renderForMode } from "../src/render-modes";

const pkgCoreDir = join(import.meta.dir, "../../core");

// ---------------------------------------------------------------------------
// Task 2: static caching
// ---------------------------------------------------------------------------
describe("renderForMode() — static", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("returns same HTML on repeated calls with the same cache key", async () => {
    const cache = new Map<string, string>();
    let callCount = 0;
    const factory = () => {
      callCount++;
      return h("div", null, String(callCount)) as Node;
    };

    const { content: html1 } = await renderForMode(factory, "static", cache, "/page", pkgCoreDir);
    const { content: html2 } = await renderForMode(factory, "static", cache, "/page", pkgCoreDir);

    expect(html1).toBe(html2);
    expect(callCount).toBe(1); // factory called only once — cache hit on second call
  });

  it("sets fromCache false on first call, true on subsequent calls", async () => {
    const cache = new Map<string, string>();
    const factory = () => h("p", null, "hello") as Node;

    const { fromCache: first } = await renderForMode(factory, "static", cache, "/page", pkgCoreDir);
    const { fromCache: second } = await renderForMode(
      factory,
      "static",
      cache,
      "/page",
      pkgCoreDir,
    );

    expect(first).toBe(false);
    expect(second).toBe(true);
  });

  it("different cache keys render independently without cross-contamination", async () => {
    const cache = new Map<string, string>();

    await renderForMode(() => h("p", null, "page-a") as Node, "static", cache, "/a", pkgCoreDir);
    await renderForMode(() => h("p", null, "page-b") as Node, "static", cache, "/b", pkgCoreDir);

    expect(cache.size).toBe(2);
    expect(cache.get("/a")).toContain("page-a");
    expect(cache.get("/b")).toContain("page-b");
  });
});

// ---------------------------------------------------------------------------
// Task 3: PPR — shell + holes
// ---------------------------------------------------------------------------
describe("renderForMode() — ppr", () => {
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

    const { content } = await renderForMode(factory, "ppr", new Map(), "/ppr", pkgCoreDir);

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

    const { content } = await renderForMode(factory, "ppr", new Map(), "/ppr", pkgCoreDir);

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

    const { content } = await renderForMode(factory, "ppr", new Map(), "/ppr", pkgCoreDir);

    const shellPart = content.split("<script>")[0];
    expect(shellPart).toContain("Static Title");
  });

  it("fromCache is always false — holes are always fresh", async () => {
    const cache = new Map<string, string>();
    const factory = () =>
      h(
        "div",
        null,
        h(Dynamic, { fallback: h("span", null, "s") as Node }, h("p", null, "d") as Node) as Node,
      ) as Node;

    const { fromCache: first } = await renderForMode(factory, "ppr", cache, "/ppr", pkgCoreDir);
    const { fromCache: second } = await renderForMode(factory, "ppr", cache, "/ppr", pkgCoreDir);

    expect(first).toBe(false);
    expect(second).toBe(false);
  });

  it("shell is cached after first render and reused on subsequent requests", async () => {
    const cache = new Map<string, string>();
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

    const { content: c1 } = await renderForMode(factory, "ppr", cache, "/ppr", pkgCoreDir);
    const shell1 = c1.split("<script>")[0];

    const { content: c2 } = await renderForMode(factory, "ppr", cache, "/ppr", pkgCoreDir);

    const shell2 = c2.split("<script>")[0];

    // Shell HTML must be identical across requests
    expect(shell1).toBe(shell2);
    // Shell counter should only have incremented for the shell render on the first request
    // (holes pass also calls factory but doesn't affect shell cache)
    expect(cache.has("ppr-shell:/ppr")).toBe(true);
  });

  it("holes differ across requests when factory produces dynamic output", async () => {
    const cache = new Map<string, string>();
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

    const { content: c1 } = await renderForMode(factory, "ppr", cache, "/ppr", pkgCoreDir);
    const { content: c2 } = await renderForMode(factory, "ppr", cache, "/ppr", pkgCoreDir);

    // Patch scripts should differ because hole content changed
    const script1 = c1.split("<script>")[1];
    const script2 = c2.split("<script>")[1];
    expect(script1).not.toBe(script2);
    expect(script1).toContain("Hole-");
    expect(script2).toContain("Hole-");
  });
});

// ---------------------------------------------------------------------------
// Task 4: ISR — stale-while-revalidate
// ---------------------------------------------------------------------------
describe("renderForMode() — isr", () => {
  beforeEach(() => {
    _clearISRCache();
    _setSSR(false);
  });
  afterEach(() => _setSSR(true));

  it("first request is a cache miss — fromCache false", async () => {
    const cache = new Map<string, string>();
    const factory = () => h("p", null, "isr-content") as Node;

    const { fromCache } = await renderForMode(factory, "isr", cache, "/isr", pkgCoreDir, 0, 60);

    expect(fromCache).toBe(false);
  });

  it("second request within revalidate window is a cache hit — fromCache true", async () => {
    const cache = new Map<string, string>();
    const factory = () => h("p", null, "isr-content") as Node;

    await renderForMode(factory, "isr", cache, "/isr", pkgCoreDir, 0, 60);
    const { fromCache } = await renderForMode(factory, "isr", cache, "/isr", pkgCoreDir, 0, 60);

    expect(fromCache).toBe(true);
  });

  it("cache hit returns the same HTML as the first render", async () => {
    const cache = new Map<string, string>();
    let counter = 0;
    const factory = () => h("p", null, `render-${++counter}`) as Node;

    const { content: html1 } = await renderForMode(
      factory,
      "isr",
      cache,
      "/isr",
      pkgCoreDir,
      0,
      60,
    );
    const { content: html2 } = await renderForMode(
      factory,
      "isr",
      cache,
      "/isr",
      pkgCoreDir,
      0,
      60,
    );

    expect(html1).toBe(html2);
  });

  it("stale request — returns old content immediately and triggers background regen", async () => {
    const cache = new Map<string, string>();
    let counter = 0;
    const factory = () => h("p", null, `render-${++counter}`) as Node;

    // Prime the cache with a 0-second revalidate window so it's immediately stale.
    await renderForMode(factory, "isr", cache, "/isr", pkgCoreDir, 0, 0);

    // Wait 1ms so ageSeconds > 0, guaranteeing the entry is stale on the next call.
    await new Promise((r) => setTimeout(r, 1));

    // Stale path — cached content returned immediately (fromCache true; it IS from cache).
    const { content: staleHtml, fromCache } = await renderForMode(
      factory,
      "isr",
      cache,
      "/isr",
      pkgCoreDir,
      0,
      0,
    );

    expect(staleHtml).toContain("render-1");
    expect(fromCache).toBe(true);
  });

  it("does not store anything in the staticCache map — ISR has its own cache", async () => {
    const cache = new Map<string, string>();
    const factory = () => h("p", null, "isr") as Node;

    await renderForMode(factory, "isr", cache, "/isr", pkgCoreDir, 0, 60);
    await renderForMode(factory, "isr", cache, "/isr", pkgCoreDir, 0, 60);

    expect(cache.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 6: SSR — factory re-invoked every call
// ---------------------------------------------------------------------------
describe("renderForMode() — ssr", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("re-invokes the factory on every call — HTML differs", async () => {
    const cache = new Map<string, string>();
    let counter = 0;
    const factory = () => {
      counter++;
      return h("div", null, String(counter)) as Node;
    };

    const { content: html1 } = await renderForMode(factory, "ssr", cache, "/page", pkgCoreDir);
    const { content: html2 } = await renderForMode(factory, "ssr", cache, "/page", pkgCoreDir);

    expect(html1).not.toBe(html2);
    expect(counter).toBe(2); // factory called twice
  });

  it("fromCache is always false", async () => {
    const cache = new Map<string, string>();
    const factory = () => h("p", null, "ssr") as Node;

    const { fromCache: first } = await renderForMode(factory, "ssr", cache, "/page", pkgCoreDir);
    const { fromCache: second } = await renderForMode(factory, "ssr", cache, "/page", pkgCoreDir);

    expect(first).toBe(false);
    expect(second).toBe(false);
  });

  it("does not pollute the static cache even when called with the same key", async () => {
    const cache = new Map<string, string>();
    const factory = () => h("p", null, "ssr") as Node;

    await renderForMode(factory, "ssr", cache, "/page", pkgCoreDir);
    await renderForMode(factory, "ssr", cache, "/page", pkgCoreDir);

    expect(cache.size).toBe(0);
  });
});
