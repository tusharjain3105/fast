import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { validateFastConfig } from "../src/config";
import { routeMapPath, routesData, writeRouteMap } from "../src/route-map";
import {
  devRoutesObjectSource,
  injectRoutesData,
  isRoutesObjectModule,
  routesMapReport,
  routesRuntimeData,
  routesShipped,
  typedObjectEnabled,
} from "../src/routes-object-delivery";

// PRD-161 task 2: the runtime map from the scan, how it reaches the browser and a built server,
// and the routes.typedObject switch.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const ROUTES_OBJECT = join(REPO, "packages", "core", "src", "router", "routes-object.ts");
const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const PAGE = "export default function Page(): null {\n  return null;\n}\n";
const HANDLER = "export function GET(): Response {\n  return new Response(null);\n}\n";

function app(files: Record<string, string>, prefix = "fast-routes-delivery-"): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  scratch.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function filesOf(dir: string): ReturnType<ReturnType<typeof createRouteIndex>["files"]> {
  return createRouteIndex(join(dir, "routes")).files();
}

// ---------------------------------------------------------------------------
// Task 2: the runtime map
// ---------------------------------------------------------------------------

describe("routesData(): the runtime map from the scan", () => {
  it("holds each static route's URL and each param route's id, nested by key", () => {
    const dir = app({
      "routes/index.tsx": PAGE,
      "routes/about.tsx": PAGE,
      "routes/contact-me.tsx": PAGE,
      "routes/robots.txt.ts": HANDLER,
      "routes/blogs.tsx": PAGE,
      "routes/blogs/[slug].tsx": PAGE,
      "routes/docs/[...path].tsx": PAGE,
      "routes/(marketing)/pricing.tsx": PAGE,
      "routes/users/[id].ts": HANDLER,
      "routes/users/[id]/posts/[post].ts": HANDLER,
      "routes/legacy.tsx": `export const path = "/u/[id]";\n${PAGE}`,
      "routes/moved.tsx": `export const path = "/elsewhere";\n${PAGE}`,
      "routes/_hidden.tsx": PAGE,
    });
    expect(routesData(filesOf(dir))).toEqual({
      index: "/",
      about: "/about",
      contactMe: "/contact-me",
      robotsTxt: "/robots.txt",
      blogs: { index: "/blogs", slug: "/blogs/[slug]" },
      docs: { path: "/docs/[...path]" },
      pricing: "/pricing",
      users: { id: { index: "/users/[id]", posts: { post: "/users/[id]/posts/[post]" } } },
      legacy: "/u/[id]",
      moved: "/elsewhere",
    });
  });

  it("a param route is one whose id holds [, as in the generated type", () => {
    const dir = app({ "routes/a:b.tsx": PAGE, "routes/star*.tsx": PAGE });
    const data = routesData(filesOf(dir));
    expect(data).toEqual({ aB: "/a:b", star: "/star*" });
    writeRouteMap(dir, filesOf(dir));
    const types = readFileSync(routeMapPath(dir), "utf8");
    expect(types).toContain('readonly aB: "/a:b";');
    expect(types).not.toContain("_RouteFn");
  });

  it("is empty for an app with no routes", () => {
    const dir = app({ "routes/_helper.ts": "export const x = 1;\n" });
    expect(routesData(filesOf(dir))).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// Task 2: delivery
// ---------------------------------------------------------------------------

describe("routes-object.ts: the map written into the module", () => {
  const source = readFileSync(ROUTES_OBJECT, "utf8");

  it("recognises @fast/core's routes-object.ts, from the repo or node_modules", () => {
    expect(isRoutesObjectModule(ROUTES_OBJECT)).toBe(true);
    expect(isRoutesObjectModule("/app/node_modules/@fast/core/src/router/routes-object.ts")).toBe(
      true,
    );
    expect(isRoutesObjectModule("/app/routes/routes-object.ts")).toBe(false);
    expect(isRoutesObjectModule("/app/src/router/routes-object.ts")).toBe(false);
  });

  it("replaces the module's empty slot with the map, once", () => {
    const out = injectRoutesData(source, { about: "/about" });
    expect(out).toContain('= {"about":"/about"};');
    expect(out).not.toContain("fast:routes-data");
    expect(injectRoutesData(source, false)).toContain("= false;");
  });

  it("keeps $ sequences in a URL as written", () => {
    expect(injectRoutesData(source, { cost: "/$&" })).toContain('"/$&"');
  });

  it("refuses a source with no slot, rather than ship an empty routes object", () => {
    expect(() => injectRoutesData("export const routes = {};", {})).toThrow(/slot/);
  });

  it("dev adds the installer the HMR client calls on a route change", () => {
    const out = devRoutesObjectSource(source, { about: "/about" });
    expect(out).toContain("__FAST_INSTALL_ROUTES__ = _installRoutes");
  });
});

describe("routesMapReport(): the build's line", () => {
  it("names the size and whether the browser gets the map", () => {
    expect(routesMapReport({ about: "/about" }, true)).toBe(
      "Routes map: 18 B, shipped to the browser (client code imports routes)",
    );
    expect(routesMapReport({ about: "/about" }, false)).toBe(
      "Routes map: 18 B, not shipped (no client code imports routes)",
    );
    expect(routesMapReport(false, true)).toBe("Routes map: off (routes.typedObject: false)");
  });

  it("finds the routes object by its off message, which only that code holds", () => {
    const source = readFileSync(ROUTES_OBJECT, "utf8");
    expect(routesShipped([source])).toBe(true);
    expect(routesShipped(["console.log(1)"])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 2: routes.typedObject
// ---------------------------------------------------------------------------

describe("fast.config.ts routes.typedObject", () => {
  it("is on by default and off only for false", () => {
    expect(typedObjectEnabled(undefined)).toBe(true);
    expect(typedObjectEnabled({})).toBe(true);
    expect(typedObjectEnabled({ routes: { ariaCurrent: false } })).toBe(true);
    expect(typedObjectEnabled({ routes: { typedObject: true } })).toBe(true);
    expect(typedObjectEnabled({ routes: { typedObject: false } })).toBe(false);
  });

  it("is validated as a boolean", () => {
    expect(() => validateFastConfig({ routes: { typedObject: "no" } }, REPO)).toThrow(
      'routes.typedObject must be true or false, not "no"',
    );
    expect(() => validateFastConfig({ routes: { typedObject: false } }, REPO)).not.toThrow();
  });

  it("false gives the runtime false, and generates no routes type", () => {
    const dir = app({ "routes/index.tsx": PAGE, "routes/blogs/[slug].tsx": PAGE });
    const files = filesOf(dir);
    expect(routesRuntimeData(files, { routes: { typedObject: false } })).toBe(false);
    writeRouteMap(dir, files, { typedObject: false });
    const types = readFileSync(routeMapPath(dir), "utf8");
    expect(types).not.toContain("routes:");
    expect(types).not.toContain("_RouteFn");
    expect(types).toContain('"/blogs/[slug]": { socket: never };');
  });

  it("fast types honours the switch", () => {
    const dir = app({
      "routes/index.tsx": PAGE,
      "fast.config.ts": "export default { routes: { typedObject: false } };\n",
    });
    const result = Bun.spawnSync(["bun", CLI, "types"], { cwd: dir });
    expect(result.exitCode).toBe(0);
    expect(readFileSync(routeMapPath(dir), "utf8")).not.toContain("routes:");
  });
});

// ---------------------------------------------------------------------------
// Task 2: fast build ships the map only to an app that imports routes
// ---------------------------------------------------------------------------

function buildApp(files: Record<string, string>): { dir: string; stdout: string; js: string } {
  const dir = app(
    {
      "package.json": JSON.stringify({ name: "routes-delivery", type: "module" }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
      }),
      ...files,
    },
    "fast-routes-build-",
  );
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir, timeout: 120_000 });
  const stdout = result.stdout.toString();
  if (result.exitCode !== 0) throw new Error(`build failed:\n${stdout}${result.stderr}`);
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".js")) out.push(readFileSync(full, "utf8"));
    }
  };
  walk(join(dir, ".fast", "dist", "client"));
  return { dir, stdout, js: out.join("\n") };
}

const NAV_PAGE = [
  'import { routes } from "@fast/core";',
  "export default function Home() {",
  "  return <a href={routes.zebraCrossing}>zebra</a>;",
  "}",
  "",
].join("\n");

const PLAIN_PAGE = [
  "export default function Home() {",
  '  return <a href="/zebra-crossing">zebra</a>;',
  "}",
  "",
].join("\n");

describe("fast build: the routes map in the client bundle", () => {
  let plain = { dir: "", stdout: "", js: "" };
  let nav = { dir: "", stdout: "", js: "" };

  beforeAll(() => {
    // quiet-lane.tsx is in the map but no page names its key, so only the map can ship it.
    const routeFiles = { "routes/zebra-crossing.tsx": PAGE, "routes/quiet-lane.tsx": PAGE };
    plain = buildApp({ "routes/index.tsx": PLAIN_PAGE, ...routeFiles });
    nav = buildApp({ "routes/index.tsx": NAV_PAGE, ...routeFiles });
  }, 240_000);

  it("an app that never imports routes ships no map", () => {
    expect(plain.js).toContain("/zebra-crossing");
    expect(plain.js).not.toContain("quietLane");
    expect(routesShipped([plain.js])).toBe(false);
    expect(plain.stdout).toContain("Routes map: 73 B, not shipped");
  });

  it("an app that imports routes ships the map and reports its size", () => {
    expect(nav.js).toContain("quietLane");
    expect(nav.stdout).toContain("Routes map: 73 B, shipped to the browser");
  });

  it("the built server installs the same map ahead of the routes", () => {
    const manifest = readFileSync(join(nav.dir, ".fast", "dist", "manifest.ts"), "utf8");
    const install = readFileSync(join(nav.dir, ".fast", "dist", "routes-install.ts"), "utf8");
    expect(install).toContain(
      '_installRoutes({"index":"/","quietLane":"/quiet-lane","zebraCrossing":"/zebra-crossing"});',
    );
    const firstImport = manifest.split("\n").find((line) => line.startsWith("import "));
    expect(firstImport).toContain("routes-install.ts");
  });

  it("the page server-renders the link from the map", () => {
    const html = readFileSync(join(nav.dir, ".fast", "dist", "static", "index.html"), "utf8");
    expect(html).toContain('href="/zebra-crossing"');
  });
});
