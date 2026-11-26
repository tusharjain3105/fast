// PRD-160 task 1: a page with no renderMode export resolves to static only when a
// tracked render of it and its layouts reads nothing from the request and the
// source of the page, its layouts, its middleware and their local imports loads
// no data. Anything else is ssr, with the first blocking read and its file:line.
import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  cachedRenderMode,
  type RenderModeResolution,
  resolveRenderMode,
  resolveRenderModeBatch,
  resolveRenderModes,
} from "../src/resolve-render-mode";

const CORE = resolve(import.meta.dir, "..", "..", "core", "src");

const imports = {
  h: `import { h } from "${CORE}/dom/h";`,
  server: `import { server } from "${CORE}/ssr/render";`,
  url: `import { url } from "${CORE}/router/url";`,
  query: `import { query } from "${CORE}/reactivity/query";`,
  rpc: `import { rpc } from "${CORE}/rpc/marker";`,
  createDb: `import { createDb } from "${CORE}/db";`,
  Fast: `import { Fast } from "${CORE}/server/context";`,
  preference: `import { preference } from "${CORE}/preferences/preference";`,
};

function page(body: string, head = ""): string {
  return `${imports.h}
${head}
export default function Page(props: { params: Record<string, string> }): Node {
${body}
}
`;
}

function layout(body = "", head = ""): string {
  return `${imports.h}
${head}
export default function Layout(props: { children?: unknown }): Node {
${body}
  return h("div", null, props.children);
}
`;
}

const FILES: Record<string, string> = {
  "routes/about.tsx": page(`  return h("h1", null, "About us");`),
  "routes/themed.tsx": page(
    `  const theme = preference("theme").value;\n  return h("p", null, String(theme));`,
    imports.preference,
  ),
  "routes/cookie.tsx": page(
    `  const theme = server?.cookies.get("theme");\n  return h("p", null, String(theme));`,
    imports.server,
  ),
  "routes/header.tsx": page(
    `  const lang = server?.headers["accept-language"];\n  return h("p", null, String(lang));`,
    imports.server,
  ),
  "routes/session.tsx": page(
    `  const who = server?.session;\n  return h("p", null, String(who));`,
    imports.server,
  ),
  "routes/search.tsx": page(
    `  const q = url.query.q;\n  return h("p", null, String(q));`,
    imports.url,
  ),
  "routes/posts/[slug].tsx": page(`  return h("p", null, props.params.slug);`),
  "routes/docs/[slug].tsx": page(
    `  const extra = props.params.slug === "b" ? server?.cookies.get("x") : "";\n  return h("p", null, props.params.slug + String(extra));`,
    `${imports.server}\nexport function params() { return [{ slug: "a" }, { slug: "b" }]; }`,
  ),
  "routes/loader.tsx": page(
    `  return h("p", null, "loaded");`,
    `export async function loader() { return { n: 1 }; }`,
  ),
  "routes/listing.tsx": page(
    `  const posts = query(async () => [1]);\n  return h("p", null, String(posts.loading.value));`,
    imports.query,
  ),
  "routes/call.tsx": page(
    `  void loadPosts();\n  return h("p", null, "rpc");`,
    `import { loadPosts } from "../lib/api";`,
  ),
  "lib/api.ts": `${imports.rpc}\nexport const loadPosts = rpc(async () => [1]);\n`,
  "routes/remote.tsx": page(
    `  void fetch("http://127.0.0.1:9/never").catch(() => null);\n  return h("p", null, "fetch");`,
  ),
  "routes/secret.tsx": page(
    `  return h("p", null, secret());`,
    `import { secret } from "../lib/keys.server";`,
  ),
  "lib/keys.server.ts": `export function secret(): string { return "s"; }\n`,
  "routes/rows.tsx": page(
    `  const row = db._db.query("select 1 as one").get() as { one: number };\n  return h("p", null, String(row.one));`,
    `import db from "../db/index";`,
  ),
  "db/index.ts": `${imports.createDb}\nexport default createDb({ url: ":memory:" });\n`,
  "routes/hidden.tsx": page(
    `  void getJson();\n  return h("p", null, "hidden");`,
    `import { getJson } from "hidden-lib";`,
  ),
  "routes/guarded.tsx": page(
    `  return h("p", null, "guarded");`,
    `export function guard() { return true; }`,
  ),
  "routes/declared.tsx": page(
    `  return h("p", null, String(server?.cookies.get("theme")));`,
    `${imports.server}\nexport const renderMode = "isr";`,
  ),
  "routes/members/_layout.tsx": `${imports.h}
export default function Layout(props: { children?: unknown }): Node {
  async function loadUser(): Promise<void> {
    await fetch("/api/auth/me");
  }
  return h("div", { onMount: () => void loadUser() }, props.children);
}
`,
  "routes/members/index.tsx": page(`  return h("p", null, "members");`),
  "routes/shop/_layout.tsx": layout(`  void server?.cookies.get("cart");`, imports.server),
  "routes/shop/index.tsx": page(`  return h("p", null, "shop");`),
  "routes/admin/_middleware.ts": `export default async function middleware(ctx: { cookies: { get(n: string): unknown } }, next: () => Promise<Response>): Promise<Response> {
  void ctx.cookies.get("sid");
  return next();
}
`,
  "routes/admin/index.tsx": page(`  return h("p", null, "admin");`),
  "routes/logged/_middleware.ts": `export const pure = true;
export default async function middleware(_ctx: unknown, next: () => Promise<Response>): Promise<Response> {
  return next();
}
`,
  "routes/logged/index.tsx": page(`  return h("p", null, "logged");`),
  "routes/counted/_middleware.ts": `export default async function middleware(_ctx: unknown, next: () => Promise<Response>): Promise<Response> {
  (globalThis as Record<string, unknown>).__fastCounted = 1;
  return next();
}
`,
  "routes/counted/index.tsx": page(`  return h("p", null, "counted");`),
  "routes/open/_middleware.ts": `import { cors } from "${CORE}/middleware/cors";
export default cors({ origin: "*" });
`,
  "routes/open/index.tsx": page(`  return h("p", null, "open");`),
  "routes/mixed/_middleware.ts": `import { compose } from "${CORE}/middleware/compose";
import { cors } from "${CORE}/middleware/cors";
export default compose(cors({ origin: "*" }), (_ctx, next) => next());
`,
  "routes/mixed/index.tsx": page(`  return h("p", null, "mixed");`),
  "routes/pureload/_middleware.ts": `export const pure = true;
export default async function middleware(_ctx: unknown, next: () => Promise<Response>): Promise<Response> {
  await fetch("http://127.0.0.1:9/never").catch(() => null);
  return next();
}
`,
  "routes/pureload/index.tsx": page(`  return h("p", null, "pureload");`),
  "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./*"] } } }),
  "routes/alias.tsx": page(
    `  return h("p", null, String(feed));`,
    `import { feed } from "@/lib/feed";`,
  ),
  "lib/feed.ts": `export const feed = await fetch("http://127.0.0.1:9/never").catch(() => null);\n`,
  "routes/deep.tsx": page(
    `  void load;\n  return h("p", null, "deep");`,
    `import { load } from "../lib/deep/a1";`,
  ),
  "lib/deep/a1.ts": `export { load } from "./a2";\n`,
  "lib/deep/a2.ts": `export { load } from "./a3";\n`,
  "lib/deep/a3.ts": `export { load } from "./a4";\n`,
  "lib/deep/a4.ts": `export { load } from "./a5";\n`,
  "lib/deep/a5.ts": `export function load(): Promise<unknown> {\n  return fetch("http://127.0.0.1:9/never");\n}\n`,
  "routes/feed-store.tsx": page(
    `  return h("p", null, String(posts.loading.value));`,
    `import { posts } from "../lib/store";`,
  ),
  "lib/store.ts": `import * as core from "${CORE}/reactivity/query";
export const posts = core["query"](async () => [1]);
`,
  "routes/sqlite.tsx": page(
    `  return h("p", null, typeof Database);`,
    `import { Database } from "bun:sqlite";`,
  ),
  "routes/toolkit.tsx": page(
    `  return h("p", null, String(chunk([1, 2], 1).length));`,
    `import { chunk } from "es-toolkit";`,
  ),
  // A package: the source check does not follow it, the tracked render still sees its fetch.
  "node_modules/hidden-lib/package.json": JSON.stringify({
    name: "hidden-lib",
    type: "module",
    main: "index.js",
  }),
  "node_modules/hidden-lib/index.js": `export function getJson() { return fetch("http://127.0.0.1:9/never").catch(() => null); }\n`,
  "node_modules/es-toolkit/package.json": JSON.stringify({
    name: "es-toolkit",
    type: "module",
    main: "index.js",
  }),
  "node_modules/es-toolkit/index.js": `export function chunk(list, size) { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; }\n`,
  "routes/locale.tsx": page(
    `  const locale = Fast.server?.locale;\n  return h("p", null, String(locale));`,
    imports.Fast,
  ),
  "routes/hang.tsx": page(`  return h("p", null, "hang");`, `await new Promise(() => undefined);`),
  "lib/counter.ts": `const scope = globalThis as Record<string, unknown>;
scope.__fastResolveCount = Number(scope.__fastResolveCount ?? 0) + 1;
export const count = 1;
`,
  "routes/counted-page.tsx": page(
    `  return h("p", null, String(count));`,
    `import { count } from "../lib/counter";`,
  ),
  "routes/guides/[slug].tsx": page(
    `  return h("p", null, props.params.slug + String(count));`,
    `import { count } from "../../lib/counter";\nexport function params() { return [{ slug: "a" }, { slug: "b" }]; }`,
  ),
  "routes/spin.tsx": page(`  while (Date.now() > 0) {}\n  return h("p", null, "never");`),
  "routes/broken.tsx": page(`  throw new Error(\`cannot read \${import.meta.path}\`);`),
};

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "fast-resolve-")));
for (const [file, body] of Object.entries(FILES)) {
  mkdirSync(dirname(join(ROOT, file)), { recursive: true });
  writeFileSync(join(ROOT, file), body);
}
const ROUTES = join(ROOT, "routes");

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function lineOf(file: string, needle: string): string {
  const lines = (FILES[file] ?? "").split("\n");
  const index = lines.findIndex((line) => line.includes(needle));
  if (index === -1) throw new Error(`${needle} not in ${file}`);
  return `${file}:${index + 1}`;
}

function resolvePage(file: string, pattern: string): Promise<RenderModeResolution> {
  return resolveRenderMode({ root: ROOT, routesDir: ROUTES, pattern, pageFile: join(ROOT, file) });
}

// ---------------------------------------------------------------------------
// Task 1: auto resolves static only when nothing needs the request
// ---------------------------------------------------------------------------
describe("resolveRenderMode(): static", () => {
  it("a page with no data and no request reads: static (auto)", async () => {
    expect(await resolvePage("routes/about.tsx", "/about")).toEqual({
      mode: "static",
      source: "auto",
    });
  });

  it("a middleware exporting pure = true keeps its pages static", async () => {
    const resolved = await resolvePage("routes/logged/index.tsx", "/logged");
    expect(resolved.mode).toBe("static");
  });

  it("a cors() middleware keeps its pages static", async () => {
    expect((await resolvePage("routes/open/index.tsx", "/open")).mode).toBe("static");
  });

  it("a layout that fetches only in onMount keeps its pages static", async () => {
    expect(await resolvePage("routes/members/index.tsx", "/members")).toEqual({
      mode: "static",
      source: "auto",
    });
  });

  it("an es-toolkit import stays static", async () => {
    expect(await resolvePage("routes/toolkit.tsx", "/toolkit")).toEqual({
      mode: "static",
      source: "auto",
    });
  });
});

describe("resolveRenderMode(): request reads give ssr", () => {
  it("a cookie read: ssr with the cookie and its line", async () => {
    expect(await resolvePage("routes/cookie.tsx", "/cookie")).toEqual({
      mode: "ssr",
      source: "auto",
      reason: 'reads cookie "theme"',
      at: lineOf("routes/cookie.tsx", "cookies.get"),
    });
  });

  it("a header read: ssr", async () => {
    const resolved = await resolvePage("routes/header.tsx", "/header");
    expect(resolved.reason).toBe('reads header "accept-language"');
    expect(resolved.at).toBe(lineOf("routes/header.tsx", "accept-language"));
  });

  it("a session read: ssr", async () => {
    const resolved = await resolvePage("routes/session.tsx", "/session");
    expect(resolved.reason).toBe("reads session");
    expect(resolved.at).toBe(lineOf("routes/session.tsx", "server?.session"));
  });

  it("a query read: ssr", async () => {
    const resolved = await resolvePage("routes/search.tsx", "/search");
    expect(resolved.mode).toBe("ssr");
    expect(resolved.reason).toBe("reads url.query");
    expect(resolved.at).toBe(lineOf("routes/search.tsx", "url.query"));
  });

  it("route params without params(): ssr, has params", async () => {
    const resolved = await resolvePage("routes/posts/[slug].tsx", "/posts/:slug");
    expect(resolved).toEqual({
      mode: "ssr",
      source: "auto",
      reason: "has params",
      at: "routes/posts/[slug].tsx:1",
    });
  });

  it("a layout that reads the request: ssr at the layout's line", async () => {
    const resolved = await resolvePage("routes/shop/index.tsx", "/shop");
    expect(resolved.reason).toBe('reads cookie "cart"');
    expect(resolved.at).toBe(lineOf("routes/shop/_layout.tsx", "cookies.get"));
  });

  it("an unmarked middleware: ssr, it runs per request", async () => {
    const resolved = await resolvePage("routes/admin/index.tsx", "/admin");
    expect(resolved.reason).toBe("middleware runs per request");
    expect(resolved.at).toBe(lineOf("routes/admin/_middleware.ts", "export default"));
  });

  it("a middleware with a side effect is never run to resolve", async () => {
    const resolved = await resolvePage("routes/counted/index.tsx", "/counted");
    expect(resolved.reason).toBe("middleware runs per request");
    expect((globalThis as Record<string, unknown>).__fastCounted).toBeUndefined();
  });

  it("compose() of cors() and an unmarked middleware: ssr", async () => {
    const resolved = await resolvePage("routes/mixed/index.tsx", "/mixed");
    expect(resolved.reason).toBe("middleware runs per request");
  });

  it("a pure middleware still goes through the load check", async () => {
    const resolved = await resolvePage("routes/pureload/index.tsx", "/pureload");
    expect(resolved.reason).toBe("loads data: fetch()");
    expect(resolved.at).toBe(lineOf("routes/pureload/_middleware.ts", "fetch("));
  });

  it("a guard: ssr", async () => {
    const resolved = await resolvePage("routes/guarded.tsx", "/guarded");
    expect(resolved.reason).toBe("has a guard");
    expect(resolved.at).toBe(lineOf("routes/guarded.tsx", "function guard"));
  });
});

describe("resolveRenderMode(): data loads give ssr", () => {
  it("a loader export", async () => {
    const resolved = await resolvePage("routes/loader.tsx", "/loader");
    expect(resolved).toEqual({
      mode: "ssr",
      source: "auto",
      reason: "loads data: loader",
      at: lineOf("routes/loader.tsx", "function loader"),
    });
  });

  it("a query()", async () => {
    const resolved = await resolvePage("routes/listing.tsx", "/listing");
    expect(resolved.reason).toBe("loads data: query()");
    expect(resolved.at).toBe(lineOf("routes/listing.tsx", "query(async"));
  });

  it("an rpc() in a local import", async () => {
    const resolved = await resolvePage("routes/call.tsx", "/call");
    expect(resolved.reason).toBe("loads data: rpc()");
    expect(resolved.at).toBe(lineOf("lib/api.ts", "rpc(async"));
  });

  it("a fetch", async () => {
    const resolved = await resolvePage("routes/remote.tsx", "/remote");
    expect(resolved.reason).toBe("loads data: fetch()");
    expect(resolved.at).toBe(lineOf("routes/remote.tsx", "fetch("));
  });

  it("a .server import", async () => {
    const resolved = await resolvePage("routes/secret.tsx", "/secret");
    expect(resolved.reason).toBe("loads data: .server import");
    expect(resolved.at).toBe(lineOf("routes/secret.tsx", "keys.server"));
  });

  it("a createDb read", async () => {
    const resolved = await resolvePage("routes/rows.tsx", "/rows");
    expect(resolved.reason).toBe("loads data: createDb");
    expect(resolved.at).toBe(lineOf("db/index.ts", "createDb({"));
  });

  it("a fetch the source check cannot see: caught by the tracked render", async () => {
    const resolved = await resolvePage("routes/hidden.tsx", "/hidden");
    expect(resolved.reason).toBe("loads data: fetch()");
    expect(resolved.at).toBe(lineOf("routes/hidden.tsx", "getJson()"));
  });
});

describe("resolveRenderMode(): code the source check cannot read (task 1 review)", () => {
  it("an alias import with a top-level load: followed through tsconfig paths", async () => {
    const resolved = await resolvePage("routes/alias.tsx", "/alias");
    expect(resolved.reason).toBe("loads data: fetch()");
    expect(resolved.at).toBe(lineOf("lib/feed.ts", "fetch("));
  });

  it("a load five local imports deep: followed with no depth cap", async () => {
    const resolved = await resolvePage("routes/deep.tsx", "/deep");
    expect(resolved.reason).toBe("loads data: fetch()");
    expect(resolved.at).toBe(lineOf("lib/deep/a5.ts", "fetch("));
  });

  it("a module-level query() in an imported store: recorded though imported before", async () => {
    const resolved = await resolvePage("routes/feed-store.tsx", "/feed-store");
    expect(resolved.reason).toBe("loads data: query()");
    expect(resolved.at).toBe(lineOf("lib/store.ts", 'core["query"]'));
  });

  it("a raw bun:sqlite import: ssr, naming the import", async () => {
    const resolved = await resolvePage("routes/sqlite.tsx", "/sqlite");
    expect(resolved.reason).toBe('loads data: import "bun:sqlite"');
    expect(resolved.at).toBe(lineOf("routes/sqlite.tsx", "bun:sqlite"));
  });

  it("a Fast.server field read: ssr", async () => {
    const resolved = await resolvePage("routes/locale.tsx", "/locale");
    expect(resolved.mode).toBe("ssr");
    expect(resolved.reason).toBe("loads data: Fast.server");
    expect(resolved.at).toBe(lineOf("routes/locale.tsx", "Fast.server"));
  });

  it("a page that never settles: ssr after the timeout, fetch restored", async () => {
    const original = globalThis.fetch;
    const resolved = await resolveRenderMode({
      root: ROOT,
      routesDir: ROUTES,
      pattern: "/hang",
      pageFile: join(ROOT, "routes/hang.tsx"),
      timeoutMs: 200,
    });
    expect(resolved).toEqual({ mode: "ssr", source: "auto", reason: "render timed out" });
    expect(globalThis.fetch).toBe(original);
  });

  it("a failure reason holds no absolute path", async () => {
    const resolved = await resolvePage("routes/broken.tsx", "/broken");
    expect(resolved.reason).toBe("render failed: cannot read routes/broken.tsx");
    expect(resolved.reason).not.toContain(ROOT);
  });
});

describe("resolveRenderMode(): a subprocess does the work", () => {
  it("an app module's top-level code never runs in the caller's process", async () => {
    expect((await resolvePage("routes/counted-page.tsx", "/counted-page")).mode).toBe("static");
    expect((globalThis as Record<string, unknown>).__fastResolveCount).toBeUndefined();
  });

  it("two params() paths: resolved without running app modules in the caller", async () => {
    const paths = await resolveRenderModes({
      root: ROOT,
      routesDir: ROUTES,
      pattern: "/guides/:slug",
      pageFile: join(ROOT, "routes/guides/[slug].tsx"),
    });
    expect(paths.map((p) => [p.path, p.resolution.mode])).toEqual([
      ["/guides/a", "static"],
      ["/guides/b", "static"],
    ]);
    expect((globalThis as Record<string, unknown>).__fastResolveCount).toBeUndefined();
  });

  it("a synchronous infinite loop: ssr after the limit, and the next page still resolves", async () => {
    const started = Date.now();
    const [spin, about] = await resolveRenderModeBatch(
      { root: ROOT, routesDir: ROUTES, timeoutMs: 1000 },
      [
        { file: join(ROOT, "routes/spin.tsx"), pattern: "/spin" },
        { file: join(ROOT, "routes/about.tsx"), pattern: "/about" },
      ],
    );
    expect(spin?.[0]).toMatchObject({ mode: "ssr", reason: "render timed out", path: "/spin" });
    expect(about?.[0]).toMatchObject({ mode: "static", path: "/about" });
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

// ---------------------------------------------------------------------------
// Task 2 review: a preference is the visitor's, so reading one is a request read
// ---------------------------------------------------------------------------

describe("resolveRenderModeBatch(): preferences", () => {
  const THEME = {
    name: "theme",
    cookie: "fast-pref-theme",
    values: ["light", "dark"],
    default: "light",
    target: { attribute: "data-theme" },
  };

  it("a page rendering preference(name).value: ssr, naming it and its line", async () => {
    const [themed, about] = await resolveRenderModeBatch(
      { root: ROOT, routesDir: ROUTES, preferences: [THEME] },
      [
        { file: join(ROOT, "routes/themed.tsx"), pattern: "/themed" },
        { file: join(ROOT, "routes/about.tsx"), pattern: "/about" },
      ],
    );
    expect(themed?.[0]).toMatchObject({
      mode: "ssr",
      source: "auto",
      reason: 'reads preference "theme"',
      at: lineOf("routes/themed.tsx", 'preference("theme")'),
    });
    expect(about?.[0]).toMatchObject({ mode: "static", source: "auto" });
  });
});

describe("resolveRenderMode(): declared modes", () => {
  it("a declared mode is returned unchanged, whatever the page reads", async () => {
    expect(await resolvePage("routes/declared.tsx", "/declared")).toEqual({
      mode: "isr",
      source: "declared",
    });
  });
});

describe("resolveRenderModes(): params()", () => {
  it("each listed path resolves on its own", async () => {
    const paths = await resolveRenderModes({
      root: ROOT,
      routesDir: ROUTES,
      pattern: "/docs/:slug",
      pageFile: join(ROOT, "routes/docs/[slug].tsx"),
    });
    expect(paths.map((p) => [p.path, p.resolution.mode, p.resolution.reason])).toEqual([
      ["/docs/a", "static", undefined],
      ["/docs/b", "ssr", 'reads cookie "x"'],
    ]);
  });

  it("a page without params(): one path, its pattern", async () => {
    const paths = await resolveRenderModes({
      root: ROOT,
      routesDir: ROUTES,
      pattern: "/about",
      pageFile: join(ROOT, "routes/about.tsx"),
    });
    expect(paths).toEqual([
      { path: "/about", params: {}, resolution: { mode: "static", source: "auto" } },
    ]);
  });
});

describe("cachedRenderMode(): the accessor for callers that cannot render", () => {
  it("declared: the declared mode", () => {
    expect(cachedRenderMode("/nowhere.tsx", "ppr")).toEqual({ mode: "ppr", source: "declared" });
  });

  it("undeclared and not yet resolved: ssr, as before this PRD", () => {
    expect(cachedRenderMode("/nowhere.tsx", undefined)).toEqual({
      mode: "ssr",
      source: "auto",
      reason: "not resolved yet",
    });
  });

  it("undeclared and resolved: the resolution", async () => {
    await resolvePage("routes/about.tsx", "/about");
    expect(cachedRenderMode(join(ROOT, "routes/about.tsx"), undefined)).toEqual({
      mode: "static",
      source: "auto",
    });
  });
});
