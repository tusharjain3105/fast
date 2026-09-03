import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { scanRoutes } from "../../src/router/scanner";

/**
 * PRD-38: a route is classified by what a module exports, not by its filename.
 *
 * `page.tsx` and `route.ts` stop being magic names and become the two
 * degenerate cases of one rule: a module with only a default export, and a
 * module with only method exports. A module with both serves one URL to both
 * audiences.
 *
 * These fixtures are real files because classification requires importing the
 * module. The older scanner tests mock `fs` instead, which works only while the
 * scan never reads what a file exports.
 */

const DIR = join(process.cwd(), "temp-pages-scan-routes");

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

const PAGE = `export default function Page() { return null; }`;
const GET_ONLY = `export const GET = () => ({ ok: true });`;

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });

  // A page under a free filename.
  write("explore.tsx", PAGE);
  // The classic pair, still expressible.
  write("classic/page.tsx", PAGE);
  write("classic/route.ts", GET_ONLY);
  // One file serving both audiences.
  write(
    "unified.tsx",
    `${PAGE}
export const GET = () => ({ shape: "api" });
export async function POST({ body }: { body?: unknown }) { return { got: body }; }`,
  );
  // Handlers only, no page, under a free filename.
  write("handlers.ts", `export const GET = () => 1;\nexport const DELETE = () => 2;`);
  // Neither a page nor a handler: a helper that happens to live here.
  write("_helper.ts", `export const helper = () => 1;`);
  // Dynamic and catch-all segments still map the same way.
  write("posts/[id].tsx", PAGE);
  write("docs/[...slug].tsx", PAGE);
  // Config exports sit alongside handlers without colliding: method names are
  // uppercase, config names are camelCase.
  write(
    "configured.tsx",
    `${PAGE}
export const title = "Configured";
export const renderMode = "ssr";
export const GET = () => ({ ok: true });`,
  );
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

async function routeFor(path: string) {
  const routes = await scanRoutes(DIR);
  return routes.find((r) => r.path === path);
}

describe("scanRoutes - classification by export", () => {
  it("registers a page from a default export under any filename", async () => {
    const route = await routeFor("/explore");
    expect(route).toBeDefined();
    expect(typeof route?.page).toBe("function");
    expect(route?.methods ?? {}).toEqual({});
  });

  it("registers handlers from method exports under any filename", async () => {
    const route = await routeFor("/handlers");
    expect(route?.page).toBeUndefined();
    expect(Object.keys(route?.methods ?? {}).sort()).toEqual(["DELETE", "GET"]);
  });

  it("registers a page and handlers from one file", async () => {
    const route = await routeFor("/unified");
    expect(typeof route?.page).toBe("function");
    expect(Object.keys(route?.methods ?? {}).sort()).toEqual(["GET", "POST"]);
  });

  it("still supports the page.tsx and route.ts pair", async () => {
    // The compatibility claim: existing projects move no files.
    const route = await routeFor("/classic");
    expect(typeof route?.page).toBe("function");
    expect(Object.keys(route?.methods ?? {})).toEqual(["GET"]);
  });

  it("ignores a module that is neither a page nor a handler", async () => {
    const routes = await scanRoutes(DIR);
    expect(routes.some((r) => r.path.includes("helper"))).toBe(false);
  });

  it("reads handlers from a .ts file and pages from .tsx", async () => {
    expect((await routeFor("/handlers"))?.methods?.GET).toBeDefined();
    expect((await routeFor("/explore"))?.page).toBeDefined();
  });

  it("keeps dynamic and catch-all segment mapping unchanged", async () => {
    expect(await routeFor("/posts/:id")).toBeDefined();
    expect(await routeFor("/docs/*")).toBeDefined();
  });

  it("does not mistake a config export for a handler", async () => {
    const route = await routeFor("/configured");
    expect(Object.keys(route?.methods ?? {})).toEqual(["GET"]);
    expect(typeof route?.page).toBe("function");
  });

  it("carries the file path on every route, for error messages", async () => {
    expect((await routeFor("/explore"))?.filePath).toContain("explore.tsx");
  });
});

describe("scanRoutes - filename equivalence", () => {
  const EQUIV = join(process.cwd(), "temp-pages-equivalence");
  const w = (rel: string, body: string) => {
    const full = join(EQUIV, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };

  it("treats explore.tsx, explore/index.tsx and explore/page.tsx alike", async () => {
    for (const variant of ["explore.tsx", "explore/index.tsx", "explore/page.tsx"]) {
      rmSync(EQUIV, { recursive: true, force: true });
      w(variant, PAGE);
      const routes = await scanRoutes(EQUIV);
      expect(routes.map((r) => r.path)).toEqual(["/explore"]);
    }
    rmSync(EQUIV, { recursive: true, force: true });
  });

  it("maps a root page to /", async () => {
    rmSync(EQUIV, { recursive: true, force: true });
    w("index.tsx", PAGE);
    expect((await scanRoutes(EQUIV)).map((r) => r.path)).toEqual(["/"]);
    rmSync(EQUIV, { recursive: true, force: true });
  });

  it("maps a root route.ts to /", async () => {
    rmSync(EQUIV, { recursive: true, force: true });
    w("route.ts", GET_ONLY);
    expect((await scanRoutes(EQUIV)).map((r) => r.path)).toEqual(["/"]);
    rmSync(EQUIV, { recursive: true, force: true });
  });

  it("skips _layout and other underscore-prefixed modules", async () => {
    rmSync(EQUIV, { recursive: true, force: true });
    w("_layout.tsx", PAGE);
    w("_ui/button.tsx", PAGE);
    w("real.tsx", PAGE);
    expect((await scanRoutes(EQUIV)).map((r) => r.path)).toEqual(["/real"]);
    rmSync(EQUIV, { recursive: true, force: true });
  });

  it("skips ws.ts, which the websocket scanner owns", async () => {
    rmSync(EQUIV, { recursive: true, force: true });
    w("chat/ws.ts", `export const open = () => {};`);
    w("chat/page.tsx", PAGE);
    const routes = await scanRoutes(EQUIV);
    expect(routes.map((r) => r.path)).toEqual(["/chat"]);
    expect(routes[0]?.methods ?? {}).toEqual({});
    rmSync(EQUIV, { recursive: true, force: true });
  });
});
