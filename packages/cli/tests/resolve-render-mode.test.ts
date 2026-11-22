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
    `import { getJson } from "OUTSIDE/lib.ts";`,
  ),
  "routes/guarded.tsx": page(
    `  return h("p", null, "guarded");`,
    `export function guard() { return true; }`,
  ),
  "routes/declared.tsx": page(
    `  return h("p", null, String(server?.cookies.get("theme")));`,
    `${imports.server}\nexport const renderMode = "isr";`,
  ),
  "routes/shop/_layout.tsx": layout(`  void server?.cookies.get("cart");`, imports.server),
  "routes/shop/index.tsx": page(`  return h("p", null, "shop");`),
  "routes/admin/_middleware.ts": `export default async function middleware(ctx: { cookies: { get(n: string): unknown } }, next: () => Promise<Response>): Promise<Response> {
  void ctx.cookies.get("sid");
  return next();
}
`,
  "routes/admin/index.tsx": page(`  return h("p", null, "admin");`),
  "routes/logged/_middleware.ts": `export default async function middleware(_ctx: unknown, next: () => Promise<Response>): Promise<Response> {
  return next();
}
`,
  "routes/logged/index.tsx": page(`  return h("p", null, "logged");`),
};

// A helper outside the app, as a package would be: the source check does not follow it.
const OUTSIDE_LIB = `export function getJson(): Promise<unknown> {
  return fetch("http://127.0.0.1:9/never").catch(() => null);
}
`;

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "fast-resolve-")));
const OUTSIDE = realpathSync(mkdtempSync(join(tmpdir(), "fast-resolve-lib-")));
writeFileSync(join(OUTSIDE, "lib.ts"), OUTSIDE_LIB);
for (const [file, body] of Object.entries(FILES)) {
  mkdirSync(dirname(join(ROOT, file)), { recursive: true });
  writeFileSync(join(ROOT, file), body.replace("OUTSIDE", OUTSIDE));
}
const ROUTES = join(ROOT, "routes");

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
  rmSync(OUTSIDE, { recursive: true, force: true });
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

  it("a middleware that reads nothing keeps its pages static", async () => {
    const resolved = await resolvePage("routes/logged/index.tsx", "/logged");
    expect(resolved.mode).toBe("static");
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

  it("a middleware that reads the request: ssr at the middleware's line", async () => {
    const resolved = await resolvePage("routes/admin/index.tsx", "/admin");
    expect(resolved.reason).toBe('middleware reads cookie "sid"');
    expect(resolved.at).toBe(lineOf("routes/admin/_middleware.ts", "cookies.get"));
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
