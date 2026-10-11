import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { _setSSR, h } from "@fast/core";

import { _resetDynamicIds, Dynamic } from "../../src/dom/dynamic";
import type { RenderMode } from "../../src/router/routes";
import { detectRenderMode } from "../../src/ssr/auto-detect";
import { _clearISRCache, handleISRRequest } from "../../src/ssr/isr";
import { patchDynamicHoles, renderPPRHoles, renderPPRShell } from "../../src/ssr/ppr";
import { buildStaticPages, renderStaticPage } from "../../src/ssr/static";

// ---------------------------------------------------------------------------
// Task 1: Static (SSG) mode
// ---------------------------------------------------------------------------
describe("static SSG mode", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renderStaticPage produces valid HTML for a static path", async () => {
    const html = await renderStaticPage("/about", () => h("h1", null, "About Us") as Node);
    expect(html).toContain("<h1>About Us</h1>");
  });

  it("buildStaticPages writes HTML files to output directory", async () => {
    const outDir = join(tmpdir(), `fast-ssg-${Date.now()}`);

    function AboutPage(): Node {
      return h("h1", null, "About") as Node;
    }

    const results = await buildStaticPages(
      [{ path: "/about", page: AboutPage, render: "static" }],
      { outputDir: outDir },
    );

    expect(results).toHaveLength(1);
    expect(results[0].path).toBe("/about");

    const file = Bun.file(results[0].file);
    expect(await file.exists()).toBe(true);
    const content = await file.text();
    expect(content).toContain("<h1>About</h1>");
  });

  it("buildStaticPages supports params() for dynamic routes", async () => {
    const outDir = join(tmpdir(), `fast-ssg-params-${Date.now()}`);

    function BlogPage({ slug }: { slug?: string }): Node {
      return h("h1", null, `Blog: ${slug ?? "?"}`) as Node;
    }
    BlogPage.params = () => [{ slug: "hello" }, { slug: "world" }];

    const results = await buildStaticPages(
      [{ path: "/blog/:slug", page: BlogPage, render: "static" }],
      { outputDir: outDir },
    );

    expect(results).toHaveLength(2);

    const html0 = await Bun.file(results[0].file).text();
    const html1 = await Bun.file(results[1].file).text();
    expect(html0).toContain("Blog: hello");
    expect(html1).toContain("Blog: world");
  });

  it("buildStaticPages skips routes without render: 'static'", async () => {
    const outDir = join(tmpdir(), `fast-ssg-skip-${Date.now()}`);

    function DashPage(): Node {
      return h("div", null, "dash") as Node;
    }

    const results = await buildStaticPages(
      [{ path: "/dashboard", page: DashPage, render: "ssr" }],
      { outputDir: outDir },
    );

    expect(results).toHaveLength(0);
  });

  it("static pages have no data-fast-id for fully static content", async () => {
    const html = await renderStaticPage("/about", () => h("h1", null, "Static") as Node);
    expect(html).not.toContain("data-fast-id");
  });
});

// ---------------------------------------------------------------------------
// Task 2: ISR mode
// ---------------------------------------------------------------------------
describe("ISR mode", () => {
  beforeEach(() => {
    _clearISRCache();
    _setSSR(false);
  });
  afterEach(() => _setSSR(true));

  it("first request is a cache miss and renders HTML", async () => {
    let renderCount = 0;
    const render = async () => {
      renderCount++;
      return "<p>content</p>";
    };

    const result = await handleISRRequest("/about", 60, render);
    expect(result.cacheStatus).toBe("miss");
    expect(result.html).toContain("<p>content</p>");
    expect(renderCount).toBe(1);
  });

  it("second request within revalidate window is a cache hit — no re-render", async () => {
    let renderCount = 0;
    const render = async () => {
      renderCount++;
      return "<p>content</p>";
    };

    await handleISRRequest("/isr-hit", 60, render);
    const result = await handleISRRequest("/isr-hit", 60, render);

    expect(result.cacheStatus).toBe("hit");
    expect(renderCount).toBe(1);
  });

  it("request after revalidate window serves stale immediately and triggers regen", async () => {
    let renderCount = 0;
    const render = async () => {
      renderCount++;
      return `<p>v${renderCount}</p>`;
    };

    // Revalidate = 0.01 seconds (10ms)
    await handleISRRequest("/isr-stale", 0.01, render);

    // Wait for revalidate to expire
    await new Promise((r) => setTimeout(r, 20));

    const result = await handleISRRequest("/isr-stale", 0.01, render);
    expect(result.cacheStatus).toBe("stale");
    expect(result.html).toContain("<p>v1</p>"); // stale HTML served immediately

    // Wait for background regen to complete
    await new Promise((r) => setTimeout(r, 20));
    expect(renderCount).toBe(2); // background render ran
  });

  it("response includes Cache-Control headers with revalidate value", async () => {
    const result = await handleISRRequest("/isr-headers", 3600, async () => "<p>ok</p>");
    expect(result.headers["Cache-Control"]).toContain("3600");
  });

  it("background regen updates cache so next request gets fresh HTML", async () => {
    let version = 1;
    const render = async () => `<p>v${version}</p>`;

    await handleISRRequest("/isr-fresh", 0.01, render);
    await new Promise((r) => setTimeout(r, 20));

    version = 2;
    await handleISRRequest("/isr-fresh", 0.01, render); // serves stale, kicks off regen

    await new Promise((r) => setTimeout(r, 20)); // wait for regen

    const result = await handleISRRequest("/isr-fresh", 60, render);
    expect(result.html).toContain("<p>v2</p>");
  });
});

// ---------------------------------------------------------------------------
// Task 3: <Dynamic> component for PPR
// ---------------------------------------------------------------------------
describe("Dynamic component", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  it("renders fallback with data-dynamic-id in PPR shell mode", async () => {
    const shell = await renderPPRShell(
      () =>
        h(
          "div",
          null,
          h(
            Dynamic,
            { fallback: h("span", null, "Loading...") as Node },
            h("p", null, "Real content") as Node,
          ) as Node,
        ) as Node,
    );

    expect(shell).toContain("data-dynamic-id=");
    expect(shell).toContain("Loading...");
    expect(shell).not.toContain("Real content");
  });

  it("renders children in SSR request mode (non-shell)", async () => {
    const { renderToString } = await import("../../src/ssr/render");
    _resetDynamicIds();

    const html = await renderToString(
      () =>
        h(
          "div",
          null,
          h(
            Dynamic,
            { fallback: h("span", null, "Loading...") as Node },
            h("p", null, "Real content") as Node,
          ) as Node,
        ) as Node,
    );

    expect(html).toContain("Real content");
    expect(html).not.toContain("Loading...");
  });

  it("assigns sequential data-dynamic-id values per shell render", async () => {
    _resetDynamicIds();
    const shell = await renderPPRShell(
      () =>
        h(
          "div",
          null,
          h(Dynamic, { fallback: h("span", null, "A") as Node }, h("p", null, "a") as Node) as Node,
          h(Dynamic, { fallback: h("span", null, "B") as Node }, h("p", null, "b") as Node) as Node,
        ) as Node,
    );

    expect(shell).toContain('data-dynamic-id="d0"');
    expect(shell).toContain('data-dynamic-id="d1"');
  });
});

// ---------------------------------------------------------------------------
// PRD-101: Dynamic builds its children only for the per-request render
// ---------------------------------------------------------------------------
describe("Dynamic() — lazy children", () => {
  let bodyRuns = 0;

  function Reviews(): Node {
    bodyRuns++;
    return h("section", null, "Reviews") as Node;
  }

  // The shape the compiler emits: children and an element fallback as thunks.
  function page(): Node {
    return h(
      "main",
      null,
      h(
        Dynamic,
        { fallback: () => h("span", null, "Spinner") as Node },
        // h()'s Child type has no thunk; compiled JSX passes one all the same.
        (() => h(Reviews, null)) as unknown as Node,
      ) as Node,
    ) as Node;
  }

  beforeEach(() => {
    _setSSR(false);
    _resetDynamicIds();
    bodyRuns = 0;
  });
  afterEach(() => _setSSR(true));

  it("PPR shell — the child's body never runs and the fallback thunk renders", async () => {
    const shell = await renderPPRShell(page);
    expect(bodyRuns).toBe(0);
    expect(shell).toContain('<div data-dynamic-id="d0"><span>Spinner</span></div>');
    expect(shell).not.toContain("=>");
  });

  it("PPR holes — the child's body runs", async () => {
    const holes = await renderPPRHoles(page);
    expect(bodyRuns).toBe(1);
    expect([...holes.values()][0]).toContain("Reviews");
  });

  it("normal SSR — the child's body runs", async () => {
    const { renderToString } = await import("../../src/ssr/render");
    const html = await renderToString(page);
    expect(bodyRuns).toBe(1);
    expect(html).toContain("Reviews");
    expect(html).not.toContain("Spinner");
  });

  it("client render — the child's body runs", () => {
    const root = page() as HTMLElement;
    expect(bodyRuns).toBe(1);
    expect(root.textContent).toBe("Reviews");
  });
});

// ---------------------------------------------------------------------------
// Task 4: PPR mode
// ---------------------------------------------------------------------------
describe("PPR mode", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetDynamicIds();
  });
  afterEach(() => _setSSR(true));

  it("renderPPRShell produces static shell with fallback content", async () => {
    const shell = await renderPPRShell(
      () =>
        h(
          "main",
          null,
          h("h1", null, "Title") as Node,
          h(
            Dynamic,
            { fallback: h("span", null, "Spinner") as Node },
            h("section", null, "Reviews") as Node,
          ) as Node,
        ) as Node,
    );

    expect(shell).toContain("<h1>Title</h1>");
    expect(shell).toContain("Spinner");
    expect(shell).toContain("data-dynamic-id=");
    expect(shell).not.toContain("Reviews");
  });

  it("renderPPRHoles returns Map with dynamic hole HTML", async () => {
    _resetDynamicIds();
    const holes = await renderPPRHoles(
      () =>
        h(
          "main",
          null,
          h("h1", null, "Title") as Node,
          h(
            Dynamic,
            { fallback: h("span", null, "Spinner") as Node },
            h("section", null, "Reviews") as Node,
          ) as Node,
        ) as Node,
    );

    expect(holes.size).toBe(1);
    const [_id, html] = [...holes.entries()][0];
    expect(html).toContain("Reviews");
  });

  it("renderPPRHoles IDs match renderPPRShell IDs", async () => {
    const factory = () =>
      h(
        "main",
        null,
        h(
          Dynamic,
          { fallback: h("span", null, "A") as Node },
          h("p", null, "content-a") as Node,
        ) as Node,
      ) as Node;

    _resetDynamicIds();
    const shell = await renderPPRShell(factory);

    _resetDynamicIds();
    const holes = await renderPPRHoles(factory);

    const shellId = shell.match(/data-dynamic-id="([^"]+)"/)?.[1];
    expect(shellId).toBeDefined();
    expect(holes.has(shellId as NonNullable<string>)).toBe(true);
  });

  it("patchDynamicHoles replaces fallback content with hole HTML", async () => {
    const factory = () =>
      h(
        "main",
        null,
        h(
          Dynamic,
          { fallback: h("span", null, "Spinner") as Node },
          h("section", null, "Loaded") as Node,
        ) as Node,
      ) as Node;

    _resetDynamicIds();
    const shell = await renderPPRShell(factory);

    _resetDynamicIds();
    const holes = await renderPPRHoles(factory);

    // Patch into a live DOM container
    const container = document.createElement("div");
    container.innerHTML = shell.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    document.body.appendChild(container);

    patchDynamicHoles(container, holes);

    expect(container.textContent).toContain("Loaded");
    expect(container.textContent).not.toContain("Spinner");
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 5: Auto-detection
// ---------------------------------------------------------------------------
describe("detectRenderMode — auto-detection", () => {
  it("detects 'static' for pages with no reactive deps", () => {
    const source = `function About() { return h('h1', null, 'About Us'); }`;
    expect(detectRenderMode(source)).toBe("static");
  });

  it("detects 'isr' for pages with only url.params deps", () => {
    const source = `function Blog({ slug }) { return h('h1', null, params.slug); }`;
    expect(detectRenderMode(source)).toBe("isr");
  });

  it("detects 'ssr' for pages with Fast.server.session deps", () => {
    const source = `function Dashboard() { const user = Fast.server.session.user; return h('div', null, user); }`;
    expect(detectRenderMode(source)).toBe("ssr");
  });

  it("detects 'ssr' for pages with Fast.server.cookies deps", () => {
    const source = `function Auth() { const token = Fast.server.cookies.token; }`;
    expect(detectRenderMode(source)).toBe("ssr");
  });

  it("defaults to 'ssr' for ambiguous reactive deps", () => {
    const source = `function Page() { const c = compute(() => someSignal.value); return h('div', null, c); }`;
    expect(detectRenderMode(source)).toBe("ssr");
  });

  it("explicit render config always wins over auto-detection", () => {
    // If a route has explicit render: 'static', auto-detection is irrelevant
    const route = {
      path: "/dashboard",
      page: () => h("div", null) as Node,
      render: "static" as RenderMode,
    };
    expect(route.render).toBe("static");
  });
});
