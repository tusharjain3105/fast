import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import fs, { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { compareRouteSpecificity, createRouteIndex, scanRoutes } from "../../src/router/scanner";

// PRD-74 FR1: classification by parsed exports. Nothing under routes/ runs at scan time.

const DIR = join(process.cwd(), "temp-pages-scan-static");
const INC = join(process.cwd(), "temp-pages-route-index");
const PAGE = `export default function Page() { return null; }`;

function write(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  rmSync(INC, { recursive: true, force: true });
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  rmSync(INC, { recursive: true, force: true });
});

describe("scanRoutes() - static export analysis", () => {
  it("classifies a module without running it", async () => {
    write(
      DIR,
      "side-effect.tsx",
      `globalThis.__fastScanRan = true;\nthrow new Error("ran");\n${PAGE}`,
    );
    const routes = await scanRoutes(DIR);
    expect(routes.find((r) => r.path === "/side-effect")?.hasPage).toBe(true);
    expect((globalThis as Record<string, unknown>).__fastScanRan).toBeUndefined();
  });

  it("treats loader and socket exports as route-making", async () => {
    write(DIR, "data-page.tsx", `${PAGE}\nexport async function loader() { return {}; }`);
    write(DIR, "live.ts", `export const socket = {};`);
    const routes = await scanRoutes(DIR);
    expect(routes.find((r) => r.path === "/data-page")?.hasLoader).toBe(true);
    expect(routes.find((r) => r.path === "/live")?.socketFile).toContain("live.ts");
  });

  it("ignores export-looking text inside strings and comments", async () => {
    write(
      DIR,
      "helper-docs.ts",
      "// export default function Fake() {}\nexport const sample = `export function GET() {}`;\n",
    );
    const routes = await scanRoutes(DIR);
    expect(routes.some((r) => r.path === "/helper-docs")).toBe(false);
  });

  it("reads navigation from a string literal export", async () => {
    write(DIR, "nav-server.tsx", `${PAGE}\nexport const navigation = "server";`);
    const routes = await scanRoutes(DIR);
    expect(routes.find((r) => r.path === "/nav-server")?.navigation).toBe("server");
  });

  it("a page that imports a .flow file navigates by server partial (PRD-150)", async () => {
    write(DIR, "flow-page.tsx", `import { login } from "../flows/login.flow";\n${PAGE}`);
    write(DIR, "flow-type.tsx", `import type { login } from "../flows/login.flow";\n${PAGE}`);
    const routes = await scanRoutes(DIR);
    expect(routes.find((r) => r.path === "/flow-page")?.navigation).toBe("server");
    expect(routes.find((r) => r.path === "/flow-type")?.navigation).toBeUndefined();
  });

  it("rejects a navigation export that is not a string literal, naming the file", async () => {
    const NAV = join(DIR, "nav-case");
    write(
      NAV,
      "dynamic-nav.tsx",
      `${PAGE}\nconst mode = "server";\nexport const navigation = mode;`,
    );
    const error = await scanRoutes(NAV).then(
      () => null,
      (e: unknown) => e as Error,
    );
    // Removed now so later scans of the shared directory do not meet this file.
    rmSync(NAV, { recursive: true, force: true });
    expect(error?.name).toBe("RouteTableError");
    expect(error?.message).toContain("dynamic-nav.tsx");
    expect(error?.message).toMatch(/string literal/);
  });

  it("records the file that answers each method", async () => {
    write(DIR, "split/index.tsx", PAGE);
    write(DIR, "split/index.ts", `export const DELETE = () => 1;`);
    const route = (await scanRoutes(DIR)).find((r) => r.path === "/split");
    expect(route?.methods.DELETE).toContain(join("split", "index.ts"));
    expect(route?.filePath).toContain(join("split", "index.tsx"));
  });

  it("rejects export * because its names cannot be read statically", async () => {
    const STAR = join(DIR, "star-case");
    write(STAR, "reexport.ts", `export * from "./elsewhere";`);
    await expect(scanRoutes(STAR)).rejects.toThrow(/reexport\.ts/);
  });

  // Review Focus 2: readdir lists "[id].tsx" before "new.tsx", so order must come from the sort.
  it("orders static segments before params before catch-alls", async () => {
    const ORDER = join(DIR, "order-case");
    write(ORDER, "users/[id].tsx", PAGE);
    write(ORDER, "users/new.tsx", PAGE);
    write(ORDER, "docs/[...slug].tsx", PAGE);
    write(ORDER, "docs/intro.tsx", PAGE);
    const paths = (await scanRoutes(ORDER)).map((r) => r.path);
    expect(paths.indexOf("/users/new")).toBeLessThan(paths.indexOf("/users/:id"));
    expect(paths.indexOf("/docs/intro")).toBeLessThan(paths.indexOf("/docs/*slug"));
  });

  it("rejects a loader with no page in the same file", async () => {
    const LONE = join(DIR, "lone-loader-case");
    write(LONE, "data.ts", `export async function loader() { return {}; }`);
    await expect(scanRoutes(LONE)).rejects.toThrow(/data\.ts[\s\S]*default export/);
  });

  // PRD-105: a cached page caches its loader data with its HTML.
  it("accepts a loader with a cached renderMode", async () => {
    for (const mode of ["static", "isr", "ppr"]) {
      const CASE = join(DIR, `loader-${mode}-case`);
      write(
        CASE,
        "cached.tsx",
        `export const renderMode = "${mode}";\nexport async function loader() { return {}; }\n${PAGE}`,
      );
      expect((await scanRoutes(CASE)).map((r) => r.path)).toEqual(["/cached"]);
    }
  });

  it("accepts a loader with a computed renderMode", async () => {
    const CASE = join(DIR, "loader-computed-mode-case");
    write(
      CASE,
      "computed.tsx",
      `const mode = "ssr";\nexport const renderMode = mode;\nexport async function loader() { return {}; }\n${PAGE}`,
    );
    expect((await scanRoutes(CASE)).map((r) => r.path)).toEqual(["/computed"]);
  });

  it("accepts a loader with renderMode ssr", async () => {
    const CASE = join(DIR, "loader-ssr-case");
    write(
      CASE,
      "fresh.tsx",
      `export const renderMode = "ssr";\nexport async function loader() { return {}; }\n${PAGE}`,
    );
    expect((await scanRoutes(CASE)).map((r) => r.path)).toEqual(["/fresh"]);
  });
});

describe("compareRouteSpecificity() - ranking", () => {
  it("ranks the first differing segment: static, then param, then catch-all", () => {
    expect(compareRouteSpecificity("/users/new", "/users/:id")).toBeLessThan(0);
    expect(compareRouteSpecificity("/users/:id", "/users/*")).toBeLessThan(0);
    expect(compareRouteSpecificity("/b/:c", "/:a/x")).toBeLessThan(0);
  });
});

describe("createRouteIndex() - incremental updates", () => {
  it("picks up an added file after update()", () => {
    write(INC, "a.tsx", PAGE);
    const index = createRouteIndex(INC);
    write(INC, "b.tsx", PAGE);
    index.update(join(INC, "b.tsx"));
    expect(index.entries().map((e) => e.path)).toEqual(["/a", "/b"]);
  });

  it("drops a deleted file and everything under a deleted directory", () => {
    write(INC, "gone.tsx", PAGE);
    write(INC, "dir/one.tsx", PAGE);
    write(INC, "dir/two.tsx", PAGE);
    const index = createRouteIndex(INC);
    rmSync(join(INC, "gone.tsx"));
    rmSync(join(INC, "dir"), { recursive: true });
    index.update(join(INC, "gone.tsx"));
    index.update(join(INC, "dir"));
    const paths = index.entries().map((e) => e.path);
    expect(paths).not.toContain("/gone");
    expect(paths).not.toContain("/dir/one");
  });

  it("re-reads only the changed file", () => {
    write(INC, "c.tsx", PAGE);
    const index = createRouteIndex(INC);
    const reads = spyOn(fs, "readFileSync");
    reads.mockClear();
    index.update(join(INC, "c.tsx"));
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
  });

  it("clears a parse error once the file is fixed", () => {
    write(INC, "flaky.tsx", "export default function (");
    const index = createRouteIndex(INC);
    expect(() => index.entries()).toThrow(/flaky\.tsx/);
    write(INC, "flaky.tsx", PAGE);
    index.update(join(INC, "flaky.tsx"));
    expect(index.entries().some((e) => e.path === "/flaky")).toBe(true);
  });
});
