import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { h } from "../../core/src/dom/h";
import type { PageResult } from "../../core/src/dom/page-result";
import { _setSSR } from "../../core/src/reactivity/env";
import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";
import {
  type AssetManifest,
  buildServerBundle,
  generateAssetManifest,
  IMMUTABLE_CACHE_CONTROL,
  injectAssetTags,
  prerenderStaticRoutes,
  staticFilePath,
  writeAssetManifest,
} from "../src/build";

// Each test gets its own temp directory so there are no cross-test side effects.
let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "fast-build-test-"));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

// Build a fake Bun.build output artifact (only the fields generateAssetManifest reads).
// `relName` mirrors Bun's output layout (source path relative to project root).
function artifact(
  clientDir: string,
  relName: string,
  kind: string,
): { path: string; kind: string } {
  return { path: join(clientDir, relName), kind };
}

// ---------------------------------------------------------------------------
// Task 4: Asset manifest generation
// ---------------------------------------------------------------------------
describe("generateAssetManifest(): source → hashed output mapping", () => {
  const projectRoot = "/app";

  it("maps each route's source path to its content-hashed entry file", () => {
    const clientDir = join(tmpDir, "client");
    const routes = [
      { path: "/", filePath: "/app/routes/index.tsx" },
      { path: "/about", filePath: "/app/routes/about.tsx" },
    ];
    const outputs = [
      artifact(clientDir, "routes/index-a1b2c3.js", "entry-point"),
      artifact(clientDir, "routes/about-d4e5f6.js", "entry-point"),
      artifact(clientDir, "chunk-99zz.js", "chunk"),
    ];

    const manifest = generateAssetManifest(routes, outputs, clientDir, projectRoot);

    expect(manifest["/app/routes/index.tsx"].file).toBe("routes/index-a1b2c3.js");
    expect(manifest["/app/routes/about.tsx"].file).toBe("routes/about-d4e5f6.js");
  });

  it("disambiguates same-named page.tsx files by their directory path", () => {
    const clientDir = join(tmpDir, "client");
    const routes = [
      { path: "/blog", filePath: "/app/routes/blog/page.tsx" },
      { path: "/shop", filePath: "/app/routes/shop/page.tsx" },
    ];
    const outputs = [
      artifact(clientDir, "routes/blog/page-aaaa.js", "entry-point"),
      artifact(clientDir, "routes/shop/page-bbbb.js", "entry-point"),
    ];

    const manifest = generateAssetManifest(routes, outputs, clientDir, projectRoot);

    expect(manifest["/app/routes/blog/page.tsx"].file).toBe("routes/blog/page-aaaa.js");
    expect(manifest["/app/routes/shop/page.tsx"].file).toBe("routes/shop/page-bbbb.js");
  });

  it("records shared chunk imports and co-located css assets for each entry", () => {
    const clientDir = join(tmpDir, "client");
    const routes = [{ path: "/about", filePath: "/app/routes/about.tsx" }];
    const outputs = [
      artifact(clientDir, "routes/about-d4e5f6.js", "entry-point"),
      artifact(clientDir, "routes/about-1a2b.css", "asset"),
      artifact(clientDir, "chunk-99zz.js", "chunk"),
    ];

    const manifest = generateAssetManifest(routes, outputs, clientDir, projectRoot);

    expect(manifest["/app/routes/about.tsx"].css).toContain("routes/about-1a2b.css");
    expect(manifest["/app/routes/about.tsx"].imports).toContain("chunk-99zz.js");
  });

  it("gives each page its ancestor layouts' css, outermost first, then its own", () => {
    const clientDir = join(tmpDir, "client");
    const routes = [
      { path: "/blog/post", filePath: "/app/routes/blog/post/page.tsx" },
      { path: "/shop", filePath: "/app/routes/shop/page.tsx" },
    ];
    const outputs = [
      artifact(clientDir, "routes/blog/post/page-aaaa.js", "entry-point"),
      artifact(clientDir, "routes/shop/page-bbbb.js", "entry-point"),
      artifact(clientDir, "routes/_layout.css", "asset"),
      artifact(clientDir, "routes/blog/_layout-cccc.css", "asset"),
      artifact(clientDir, "routes/blog/post/page-dddd.css", "asset"),
      artifact(clientDir, "routes/shop/_layout-eeee.css", "asset"),
    ];

    const manifest = generateAssetManifest(routes, outputs, clientDir, projectRoot);

    expect(manifest["/app/routes/blog/post/page.tsx"].css).toEqual([
      "routes/_layout.css",
      "routes/blog/_layout-cccc.css",
      "routes/blog/post/page-dddd.css",
    ]);
    expect(manifest["/app/routes/shop/page.tsx"].css).toEqual([
      "routes/_layout.css",
      "routes/shop/_layout-eeee.css",
    ]);
  });

  it("matches output Bun rooted above the project, as it does inside a monorepo", () => {
    const clientDir = join(tmpDir, "client");
    const routes = [{ path: "/docs", filePath: "/app/routes/docs/page.tsx" }];
    const outputs = [
      artifact(clientDir, "apps/site/routes/docs/page.js", "entry-point"),
      artifact(clientDir, "apps/site/routes/_layout.css", "asset"),
      artifact(clientDir, "apps/site/otherroutes/_layout.css", "asset"),
    ];

    const manifest = generateAssetManifest(routes, outputs, clientDir, projectRoot);

    expect(manifest["/app/routes/docs/page.tsx"].file).toBe("apps/site/routes/docs/page.js");
    expect(manifest["/app/routes/docs/page.tsx"].css).toEqual(["apps/site/routes/_layout.css"]);
  });

  it("omits routes that have no matching build output", () => {
    const clientDir = join(tmpDir, "client");
    const routes = [{ path: "/ghost", filePath: "/app/routes/ghost.tsx" }];
    const outputs = [artifact(clientDir, "routes/index-a1b2c3.js", "entry-point")];

    const manifest = generateAssetManifest(routes, outputs, clientDir, projectRoot);

    expect(manifest["/app/routes/ghost.tsx"]).toBeUndefined();
  });

  it("writeAssetManifest writes valid JSON that round-trips", () => {
    const manifest: AssetManifest = {
      "/app/routes/index.tsx": { file: "index-a1b2c3.js", css: [], imports: [] },
    };
    const file = writeAssetManifest(manifest, tmpDir);

    expect(existsSync(file)).toBe(true);
    expect(file.endsWith("manifest.json")).toBe(true);
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    expect(parsed).toEqual(manifest);
  });
});

// ---------------------------------------------------------------------------
// Task 4: Script/link tag injection from manifest
// ---------------------------------------------------------------------------
describe("injectAssetTags(): manifest-driven tag injection", () => {
  it("injects a module script for the entry file before </body>", () => {
    const html = '<!DOCTYPE html><html><head></head><body><div id="root"></div></body></html>';
    const out = injectAssetTags(html, { file: "index-a1b2c3.js", css: [], imports: [] });

    expect(out).toContain(`<script type="module" src="/index-a1b2c3.js"${_INLINE_MARK}></script>`);
    // Script must sit before the closing body tag.
    expect(out.indexOf("/index-a1b2c3.js")).toBeLessThan(out.indexOf("</body>"));
  });

  it("injects stylesheet links into <head> for each css asset", () => {
    const html = "<!DOCTYPE html><html><head></head><body></body></html>";
    const out = injectAssetTags(html, {
      file: "about-d4e5f6.js",
      css: ["about-1a2b.css"],
      imports: [],
    });

    expect(out).toContain('<link rel="stylesheet" href="/about-1a2b.css">');
    expect(out.indexOf("about-1a2b.css")).toBeLessThan(out.indexOf("</head>"));
  });

  it("returns html unchanged when entry is undefined", () => {
    const html = "<html><head></head><body></body></html>";
    expect(injectAssetTags(html, undefined)).toBe(html);
  });
});

// ---------------------------------------------------------------------------
// Task 2: Static pre-rendering
// ---------------------------------------------------------------------------
describe("prerenderStaticRoutes(): render static routes to HTML files", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("writes a full HTML document with injected script tags and no SSR needed to serve it", async () => {
    const staticDir = join(tmpDir, "static");
    // Minimal Node-returning page component; renderToString turns it into HTML.
    const page = () => h("h1", null, "Hello Static") as Node;
    const routes = [{ path: "/", page, render: "static" as const }];
    const manifest: AssetManifest = {};

    const results = await prerenderStaticRoutes(routes, {
      outputDir: staticDir,
      manifest,
    });

    expect(results).toHaveLength(1);
    const file = join(staticDir, "index.html");
    expect(existsSync(file)).toBe(true);
    const html = readFileSync(file, "utf8");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Hello Static");
    expect(html).toContain('<div id="root">');
  });

  it("writes nested routes to {path}/index.html", async () => {
    const staticDir = join(tmpDir, "static");
    const page = () => h("p", null, "about page") as Node;
    const routes = [{ path: "/about", page, render: "static" as const }];

    await prerenderStaticRoutes(routes, { outputDir: staticDir, manifest: {} });

    expect(existsSync(join(staticDir, "about", "index.html"))).toBe(true);
  });

  // PRD-103: the file is what the server would render, so the client can hydrate it.
  it("renders the page inside its layouts and the Outlet anchors, with the boot script", async () => {
    const staticDir = join(tmpDir, "static");
    const layout = (props: { children?: Node }) =>
      h("div", { "data-testid": "layout" }, props.children as Node) as Node;
    const page = () => h("p", null, "inside") as Node;
    const routes = [{ path: "/", page, render: "static" as const }];

    await prerenderStaticRoutes(routes, {
      outputDir: staticDir,
      manifest: {},
      layouts: [layout],
      bootScript: '<script type="module" src="/boot.js"></script>',
    });

    const html = readFileSync(join(staticDir, "index.html"), "utf8");
    expect(html).toContain(
      '<!--outlet-0-start--><div data-testid="layout"><!--outlet-1-start--><p>inside</p><!--outlet-1-end--></div><!--outlet-0-end-->',
    );
    expect(html).toContain('<div id="root" data-fast-hydrate>');
    expect(html).toContain('<script type="module" src="/boot.js"></script>');
  });

  // PRD-110: each page gets its own layout chain.
  it("renders a route inside its own layouts, outermost first, over the shared ones", async () => {
    const staticDir = join(tmpDir, "static");
    const tagged = (tag: string) => (props: { children?: Node }) =>
      h(tag, null, props.children as Node) as Node;
    const page = () => h("p", null, "deep") as Node;
    const routes = [
      {
        path: "/a/b",
        page,
        render: "static" as const,
        layouts: [tagged("main"), tagged("section"), tagged("article")],
      },
    ];

    await prerenderStaticRoutes(routes, {
      outputDir: staticDir,
      manifest: {},
      layouts: [tagged("aside")],
    });

    const html = readFileSync(join(staticDir, "a", "b", "index.html"), "utf8");
    expect(html).toContain(
      "<!--outlet-0-start--><main><!--outlet-1-start--><section><!--outlet-2-start--><article>" +
        "<!--outlet-3-start--><p>deep</p><!--outlet-3-end--></article><!--outlet-2-end-->" +
        "</section><!--outlet-1-end--></main><!--outlet-0-end-->",
    );
    expect(html).not.toContain("<aside>");
  });

  it("a page that exports hydrate = false gets no boot script and no hydration mark", async () => {
    const staticDir = join(tmpDir, "static");
    const page = () => h("p", null, "quiet") as Node;
    const routes = [{ path: "/", page, render: "static" as const, hydrate: false }];

    await prerenderStaticRoutes(routes, {
      outputDir: staticDir,
      manifest: {},
      bootScript: '<script type="module" src="/boot.js"></script>',
    });

    const html = readFileSync(join(staticDir, "index.html"), "utf8");
    expect(html).toContain('<div id="root">');
    expect(html).not.toContain('<script type="module"');
  });

  it("runs the loader for each path with its params, and the HTML holds the data", async () => {
    const staticDir = join(tmpDir, "static");
    const seen: Array<{ params: unknown; pathname: string }> = [];
    const loader = (args: { params: Record<string, string>; url: URL }) => {
      seen.push({ params: args.params, pathname: args.url.pathname });
      return { title: `Post ${args.params.slug}` };
    };
    const page = (props: Record<string, unknown>) =>
      h("h1", null, (props.data as { title: string }).title) as Node;
    const routes = [
      {
        path: "/blog/:slug",
        page,
        render: "static" as const,
        loader,
        params: () => [{ slug: "one" }, { slug: "two" }],
      },
    ];

    await prerenderStaticRoutes(routes, { outputDir: staticDir, manifest: {} });

    expect(seen).toEqual([
      { params: { slug: "one" }, pathname: "/blog/one" },
      { params: { slug: "two" }, pathname: "/blog/two" },
    ]);
    const html = readFileSync(join(staticDir, "blog", "two", "index.html"), "utf8");
    expect(html).toContain("<h1>Post two</h1>");
    // The client adopts the data from the page's hydration state.
    expect(html).toContain(
      '"fast:loader":{"href":"/blog/two","data":{"title":"Post two"},"pathOnly":true}',
    );
  });

  it("writes no file for a path whose loader answers with a Response", async () => {
    const staticDir = join(tmpDir, "static");
    const loader = () => new Response(null, { status: 302, headers: { Location: "/" } });
    const page = () => h("p", null, "never") as Node;
    const routes = [{ path: "/moved", page, render: "static" as const, loader }];
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const results = await prerenderStaticRoutes(routes, { outputDir: staticDir, manifest: {} });
      expect(results).toHaveLength(0);
    } finally {
      console.warn = originalWarn;
    }
    expect(existsSync(join(staticDir, "moved", "index.html"))).toBe(false);
  });

  it("a loader that throws skips that path with a warning and reports it, and the build goes on", async () => {
    const staticDir = join(tmpDir, "static");
    const loader = (args: { params: Record<string, string> }) => {
      if (args.params.slug === "bad") throw new Error("database down");
      return { slug: args.params.slug };
    };
    const page = (props: Record<string, unknown>) =>
      h("p", null, (props.data as { slug: string }).slug) as Node;
    const routes = [
      {
        path: "/docs/:slug",
        page,
        render: "static" as const,
        loader,
        params: () => [{ slug: "bad" }, { slug: "good" }],
      },
    ];
    const skipped: Array<{ path: string; reason: string }> = [];
    const warnings: unknown[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.join(" "));
    try {
      const results = await prerenderStaticRoutes(routes, {
        outputDir: staticDir,
        manifest: {},
        onSkip: (path, reason) => skipped.push({ path, reason }),
      });
      expect(results.map((r) => r.path)).toEqual(["/docs/good"]);
    } finally {
      console.warn = originalWarn;
    }
    expect(skipped).toEqual([{ path: "/docs/bad", reason: "database down" }]);
    expect(String(warnings[0])).toContain("/docs/bad");
    expect(existsSync(join(staticDir, "docs", "bad", "index.html"))).toBe(false);
  });

  // PRD-134: a page or layout may return what any JSX child may be.
  it("a page returning a string, a number, nothing or an array, inside a layout returning an array", async () => {
    const staticDir = join(tmpDir, "static");
    const layout = (props: { children?: Node }) => [h("nav", null, "N") as Node, props.children];
    const pages: Record<string, () => PageResult> = {
      "/text": () => "a <b>",
      "/count": () => 42,
      "/empty": () => null,
      "/list": () => [h("p", null, "first") as Node, "second"],
    };
    const routes = Object.entries(pages).map(([path, page]) => ({
      path,
      page,
      render: "static" as const,
    }));

    await prerenderStaticRoutes(routes, { outputDir: staticDir, manifest: {}, layouts: [layout] });

    const expected: Record<string, string> = {
      text: "a &lt;b&gt;",
      count: "42",
      empty: "",
      list: "<p>first</p>second",
    };
    for (const [dir, content] of Object.entries(expected)) {
      const html = readFileSync(join(staticDir, dir, "index.html"), "utf8");
      expect(html).toContain(
        `<!--outlet-0-start--><nav>N</nav><!--outlet-1-start-->${content}<!--outlet-1-end--><!--outlet-0-end-->`,
      );
    }
  });

  it("skips non-static routes", async () => {
    const staticDir = join(tmpDir, "static");
    const page = () => h("div", null, "live") as Node;
    const routes = [{ path: "/live", page, render: "ssr" as const }];

    const results = await prerenderStaticRoutes(routes, { outputDir: staticDir, manifest: {} });

    expect(results).toHaveLength(0);
    expect(existsSync(staticDir)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 5: start — static file resolution + immutable cache
// ---------------------------------------------------------------------------
describe("staticFilePath(): request path → pre-rendered file", () => {
  it("maps / to index.html", () => {
    expect(staticFilePath("/", "/dist/static")).toBe(join("/dist/static", "index.html"));
  });

  it("maps /about to about/index.html", () => {
    expect(staticFilePath("/about", "/dist/static")).toBe(
      join("/dist/static", "about", "index.html"),
    );
  });

  it("returns null for paths that escape the static dir (traversal guard)", () => {
    expect(staticFilePath("/../../etc/passwd", "/dist/static")).toBeNull();
  });
});

describe("IMMUTABLE_CACHE_CONTROL", () => {
  it("is a long-lived immutable cache directive", () => {
    expect(IMMUTABLE_CACHE_CONTROL).toContain("immutable");
    expect(IMMUTABLE_CACHE_CONTROL).toContain("max-age=31536000");
  });
});

// ---------------------------------------------------------------------------
// Task 3: Server bundle
// ---------------------------------------------------------------------------
describe("buildServerBundle(): bundle the server entry for production", () => {
  it("bundles a Bun-target server entry to a single runnable file", async () => {
    const entry = join(tmpDir, "server-entry.ts");
    writeFileSync(
      entry,
      "export const handler = (n: number): number => n * 2;\nexport const ready = true;\n",
    );
    const outFile = join(tmpDir, "server", "index.js");

    const result = await buildServerBundle({ entry, outFile });

    expect(result.success).toBe(true);
    expect(existsSync(outFile)).toBe(true);
    expect(readFileSync(outFile, "utf8").length).toBeGreaterThan(0);
  });

  it("reports failure (without throwing) when the entry has a fatal import", async () => {
    const entry = join(tmpDir, "broken.ts");
    writeFileSync(entry, "import { nope } from './does-not-exist';\nexport default nope;\n");
    const outFile = join(tmpDir, "server", "index.js");

    const result = await buildServerBundle({ entry, outFile });

    expect(result.success).toBe(false);
  });
});

// PRD-127 review 1: the build writes param values encoded; a request finds the file whether
// its path came encoded or not.
describe("staticFilePath(): param values", () => {
  it("maps a raw or an encoded segment to the encoded file", () => {
    const encoded = join("/dist/static", "p", "a%26b", "index.html");
    expect(staticFilePath("/p/a&b", "/dist/static")).toBe(encoded);
    expect(staticFilePath("/p/a%26b", "/dist/static")).toBe(encoded);
    expect(staticFilePath("/p/h%C3%A9llo", "/dist/static")).toBe(
      join("/dist/static", "p", "h%C3%A9llo", "index.html"),
    );
  });

  it("a segment that does not decode has no file", () => {
    expect(staticFilePath("/p/%E0%A4%A", "/dist/static")).toBeNull();
  });
});
