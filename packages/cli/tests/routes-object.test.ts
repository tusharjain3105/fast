import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";

import { createRouteIndex, scanRoutes } from "../../core/src/router/scanner";
import { routeMapPath, writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-161 task 1: every route's key path in `routes`, derived from the same scan as RouteMap,
// collisions refused, and the `routes` type generated into .fast/routes.d.ts.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const TYPED = fixtureDir("routes-object-typed");
const LOOSE = fixtureDir("routes-object-loose");
const scratch: string[] = [];

afterAll(() => {
  rmSync(TYPED, { recursive: true, force: true });
  rmSync(LOOSE, { recursive: true, force: true });
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const PAGE = "export default function Page(): null {\n  return null;\n}\n";
const HANDLER = "export function GET(): Response {\n  return new Response(null);\n}\n";

function app(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "fast-routes-object-"));
  scratch.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function keysOf(dir: string): Record<string, string> {
  const routes = join(dir, "routes");
  const out: Record<string, string> = {};
  for (const file of createRouteIndex(routes).files()) {
    out[relative(routes, file.filePath).split(sep).join("/")] = file.key.join(".");
  }
  return out;
}

function refusal(dir: string): string {
  try {
    createRouteIndex(join(dir, "routes")).entries();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

// ---------------------------------------------------------------------------
// Task 1: key derivation
// ---------------------------------------------------------------------------

describe("routes object: key derivation", () => {
  it("keys every route by its file path in camelCase, nesting folders", () => {
    const dir = app({
      "routes/index.tsx": PAGE,
      "routes/about.tsx": PAGE,
      "routes/contact-me.tsx": PAGE,
      "routes/terms_of_use.tsx": PAGE,
      "routes/robots.txt.ts": HANDLER,
      "routes/404-help.tsx": PAGE,
      "routes/blogs/index.tsx": PAGE,
      "routes/blogs/[slug].tsx": PAGE,
      "routes/docs/[...path].tsx": PAGE,
      "routes/api/user-info/[user-id].ts": HANDLER,
      "routes/(marketing)/pricing.tsx": PAGE,
      "routes/(marketing)/(inner)/team/index.tsx": PAGE,
    });
    expect(keysOf(dir)).toEqual({
      "index.tsx": "index",
      "about.tsx": "about",
      "contact-me.tsx": "contactMe",
      "terms_of_use.tsx": "termsOfUse",
      "robots.txt.ts": "robotsTxt",
      "404-help.tsx": "404Help",
      "blogs/index.tsx": "blogs.index",
      "blogs/[slug].tsx": "blogs.slug",
      "docs/[...path].tsx": "docs.path",
      "api/user-info/[user-id].ts": "api.userInfo.userId",
      "(marketing)/pricing.tsx": "pricing",
      "(marketing)/(inner)/team/index.tsx": "team.index",
    });
  });

  it("leaves out _ files, _ folders and helpers with no route export", () => {
    const dir = app({
      "routes/index.tsx": PAGE,
      "routes/_private.tsx": PAGE,
      "routes/_ui/button.tsx": PAGE,
      "routes/blogs/format.ts": "export function format(): string {\n  return '';\n}\n",
    });
    expect(keysOf(dir)).toEqual({ "index.tsx": "index" });
  });

  it("export const path: the key comes from the file, the URL from path", () => {
    const dir = app({
      "routes/legacy.tsx": `export const path = "/u/[id]";\n${PAGE}`,
      "routes/old/home.tsx": `export const path = "/start";\n${PAGE}`,
    });
    expect(keysOf(dir)).toEqual({ "legacy.tsx": "legacy", "old/home.tsx": "old.home" });
    const ids = Object.fromEntries(
      createRouteIndex(join(dir, "routes"))
        .files()
        .map((file) => [file.key.join("."), file.id]),
    );
    expect(ids).toEqual({ legacy: "/u/[id]", "old.home": "/start" });
  });

  it("a file beside a folder of the same name is that folder's index", () => {
    const dir = app({
      "routes/blogs.tsx": PAGE,
      "routes/blogs/[slug].tsx": PAGE,
      "routes/users/[id].ts": HANDLER,
      "routes/users/[id]/posts/[post].ts": HANDLER,
      "routes/a.tsx": PAGE,
      "routes/a/b.tsx": PAGE,
      "routes/a/b/c.tsx": PAGE,
    });
    expect(keysOf(dir)).toEqual({
      "blogs.tsx": "blogs.index",
      "blogs/[slug].tsx": "blogs.slug",
      "users/[id].ts": "users.id.index",
      "users/[id]/posts/[post].ts": "users.id.posts.post",
      "a.tsx": "a.index",
      "a/b.tsx": "a.b.index",
      "a/b/c.tsx": "a.b.c",
    });
    expect(refusal(dir)).toBe("");
  });

  it("a page beside the folder's index handler for one URL is one key", () => {
    const dir = app({ "routes/login.tsx": PAGE, "routes/login/index.ts": HANDLER });
    expect(keysOf(dir)).toEqual({ "login.tsx": "login.index", "login/index.ts": "login.index" });
    expect(refusal(dir)).toBe("");
  });

  it("two pages for one URL, file and folder index, keep the duplicate-URL error", () => {
    const dir = app({ "routes/login.tsx": PAGE, "routes/login/index.tsx": PAGE });
    const message = refusal(dir);
    expect(message).toContain("Two files both provide a page for /login");
    expect(message).toContain(join(dir, "routes", "login.tsx"));
    expect(message).toContain(join(dir, "routes", "login", "index.tsx"));
  });

  it("a file keyed into its folder still collides with a sibling of the same key", () => {
    const dir = app({
      "routes/blogs.tsx": PAGE,
      "routes/blogs/index.tsx": `export const path = "/all-blogs";\n${PAGE}`,
    });
    const message = refusal(dir);
    expect(message).toContain(join(dir, "routes", "blogs.tsx"));
    expect(message).toContain(join(dir, "routes", "blogs", "index.tsx"));
    expect(message).toContain("routes.blogs.index");
  });

  it("optional segments: the scanner has no [[name]] syntax, so the key is the bare name", () => {
    const dir = app({ "routes/opt/[[slug]].tsx": PAGE });
    expect(keysOf(dir)).toEqual({ "opt/[[slug]].tsx": "opt.slug" });
  });

  it("refuses a file whose name has no letter or digit to key it by", () => {
    const dir = app({ "routes/-.tsx": PAGE });
    const message = refusal(dir);
    expect(message).toContain(join(dir, "routes", "-.tsx"));
    expect(message).toContain("routes object");
  });
});

// ---------------------------------------------------------------------------
// Task 1: collisions
// ---------------------------------------------------------------------------

describe("routes object: collisions", () => {
  it("refuses two routes in one folder with the same key, naming both files", () => {
    const dir = app({ "routes/contact-me.tsx": PAGE, "routes/contactMe.tsx": PAGE });
    const message = refusal(dir);
    expect(message).toContain(join(dir, "routes", "contact-me.tsx"));
    expect(message).toContain(join(dir, "routes", "contactMe.tsx"));
    expect(message).toContain("routes.contactMe");
  });

  it("refuses the same key reached through a route group", () => {
    const dir = app({
      "routes/pricing.tsx": PAGE,
      "routes/(promo)/pricing.tsx": `export const path = "/promo-pricing";\n${PAGE}`,
    });
    const message = refusal(dir);
    expect(message).toContain(join(dir, "routes", "pricing.tsx"));
    expect(message).toContain(join(dir, "routes", "(promo)", "pricing.tsx"));
  });

  it("allows a page and a handler file for one URL under one key", () => {
    const dir = app({ "routes/users.tsx": PAGE, "routes/users.ts": HANDLER });
    expect(refusal(dir)).toBe("");
  });

  it("fast build's scan refuses a collision", async () => {
    const dir = app({ "routes/a-b.tsx": PAGE, "routes/a_b.tsx": PAGE });
    let message = "";
    try {
      await scanRoutes(join(dir, "routes"));
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain(join(dir, "routes", "a-b.tsx"));
    expect(message).toContain(join(dir, "routes", "a_b.tsx"));
  });

  it("fast types refuses a collision and names both files", () => {
    const dir = app({
      "package.json": JSON.stringify({ name: "collide", type: "module" }),
      "routes/a-b.tsx": PAGE,
      "routes/aB.tsx": PAGE,
    });
    const result = Bun.spawnSync(["bun", CLI, "types"], { cwd: dir });
    const output = `${result.stdout.toString()}${result.stderr.toString()}`;
    expect(result.exitCode).not.toBe(0);
    expect(output).toContain("a-b.tsx");
    expect(output).toContain("aB.tsx");
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Task 1: the generated .fast/routes.d.ts
// ---------------------------------------------------------------------------

describe("routes object: .fast/routes.d.ts", () => {
  it("declares the nested routes type with literal URLs and param functions", () => {
    const dir = app({
      "routes/index.tsx": PAGE,
      "routes/contact-me.tsx": PAGE,
      "routes/404-help.tsx": PAGE,
      "routes/blogs/index.tsx": PAGE,
      "routes/blogs/[slug].tsx": PAGE,
      "routes/docs/[...path].tsx": PAGE,
      "routes/legacy.tsx": `export const path = "/u/[id]";\n${PAGE}`,
      "routes/users/[id].ts": HANDLER,
      "routes/users/[id]/posts/[post].ts": HANDLER,
    });
    writeRouteMap(dir, createRouteIndex(join(dir, "routes")).files());
    const out = readFileSync(routeMapPath(dir), "utf8");
    expect(out).toContain('import type { _RouteFn } from "@fast/core";');
    expect(out).toContain(
      [
        "      readonly users: {",
        "        readonly id: {",
        '          readonly index: _RouteFn<"/users/[id]">;',
        "          readonly posts: {",
        '            readonly post: _RouteFn<"/users/[id]/posts/[post]">;',
        "          };",
        "        };",
        "      };",
      ].join("\n"),
    );
    expect(out).toContain(
      [
        "  interface FastRegister {",
        "    routes: {",
        '      readonly "404Help": "/404-help";',
        "      readonly blogs: {",
        '        readonly index: "/blogs";',
        '        readonly slug: _RouteFn<"/blogs/[slug]">;',
        "      };",
        '      readonly contactMe: "/contact-me";',
        "      readonly docs: {",
        '        readonly path: _RouteFn<"/docs/[...path]">;',
        "      };",
        '      readonly index: "/";',
        '      readonly legacy: _RouteFn<"/u/[id]">;',
      ].join("\n"),
    );
  });

  it("declares an empty routes type for an app with no routes", () => {
    const dir = app({ "routes/_only.tsx": PAGE });
    writeRouteMap(dir, createRouteIndex(join(dir, "routes")).files());
    const out = readFileSync(routeMapPath(dir), "utf8");
    expect(out).toContain("    routes: {};");
    expect(out).not.toContain("_RouteFn");
  });
});

// ---------------------------------------------------------------------------
// Task 1: types (tsc)
// ---------------------------------------------------------------------------

const TYPED_ROUTES: Record<string, string> = {
  "routes/index.tsx": PAGE,
  "routes/about.tsx": PAGE,
  "routes/contact-me.tsx": PAGE,
  "routes/404-help.tsx": PAGE,
  "routes/blogs/index.tsx": PAGE,
  "routes/blogs/[slug].tsx": PAGE,
  "routes/docs/[...path].tsx": PAGE,
  "routes/(marketing)/pricing.tsx": PAGE,
  "routes/legacy.tsx": `export const path = "/u/[id]";\n${PAGE}`,
  "routes/users/[id].ts": HANDLER,
  "routes/users/[id]/posts/[post].ts": HANDLER,
};

describe("routes object: types", () => {
  it("types static routes as literals and param routes as functions of their params", () => {
    writeFixture(TYPED, {
      ...TYPED_ROUTES,
      "client/use.ts": `import { routes, type RoutePath } from "@fast/core";

export const home: "/" = routes.index;
export const about: "/about" = routes.about;
export const contact: "/contact-me" = routes.contactMe;
export const blogs: "/blogs" = routes.blogs.index;
export const pricing: "/pricing" = routes.pricing;
export const help: "/404-help" = routes["404Help"];
export const asPath: RoutePath = routes.about;
export const asString: string = routes.blogs.index;
export const post: \`/blogs/\${string}\` = routes.blogs.slug({ slug: "hi" });
export const withQuery: string = routes.blogs.slug(
  { slug: "hi" },
  { query: { ref: "nav", page: 2, draft: false, tags: ["a", 1], gone: null }, hash: "top" },
);
export const doc: \`/docs/\${string}\` = routes.docs.path({ path: ["a", "b"] });
export const legacy: \`/u/\${string}\` = routes.legacy({ id: "1" });
export const user: \`/users/\${string}\` = routes.users.id.index({ id: "1" });
export const userPost: string = routes.users.id.posts.post({ id: "1", post: "2" });

// @ts-expect-error no routes/abuot.tsx
routes.abuot;
// @ts-expect-error the slug param is missing
routes.blogs.slug({});
// @ts-expect-error the slug param is a string
routes.blogs.slug({ slug: 1 });
// @ts-expect-error a catch-all takes an array
routes.docs.path({ path: "a/b" });
// @ts-expect-error no such param
routes.legacy({ id: "1", other: "2" });
// @ts-expect-error a nested param route takes its parent's params too
routes.users.id.posts.post({ post: "2" });
// @ts-expect-error a static route is a string, not a function
routes.about({});
// @ts-expect-error "/about" is not "/blogs"
export const wrong: "/blogs" = routes.about;
// @ts-expect-error a folder is not a URL
export const folder: RoutePath = routes.blogs;
// @ts-expect-error a query value is a string, number, boolean or an array of them
routes.blogs.slug({ slug: "hi" }, { query: { nested: { a: 1 } } });
`,
    });
    writeRouteMap(TYPED, createRouteIndex(join(TYPED, "routes")).files());
    const result = typecheck(TYPED);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("types routes loosely before the first generation", () => {
    writeFixture(LOOSE, {
      "routes/index.tsx": PAGE,
      "client/use.ts": `import { routes } from "@fast/core";

export const about: string = routes.about;
export const nested: string = routes.blogs.index;
export const post: string = routes.blogs.slug({ slug: "hi" }, { hash: "top" });
`,
    });
    const result = typecheck(LOOSE);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
