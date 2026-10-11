import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { scanRoutes } from "../../src/router/scanner";

/**
 * PRD-38: the route table fails loudly.
 *
 * The dev server currently wraps its handler scan in `.catch(() => [])`, so one
 * module that throws at import empties the entire handler table and every API
 * route 404s with nothing logged. Once pages and handlers share one scan, that
 * failure mode would take the pages down too, silently. These tests pin the
 * opposite behaviour.
 */

const ROOT = join(process.cwd(), "temp-pages-scan-errors");

/** Each test gets its own directory, so no fixture leaks into the next scan. */
let DIR = ROOT;
let caseId = 0;

function fixture(): void {
  DIR = join(ROOT, `case-${++caseId}`);
}

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

const PAGE = `export default function Page() { return null; }`;

afterEach(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("route collisions", () => {
  it("rejects two files that both provide a page for one path", async () => {
    fixture();
    write("explore.tsx", PAGE);
    write("explore/index.tsx", PAGE);
    await expect(scanRoutes(DIR)).rejects.toThrow(/\/explore/);
  });

  it("names both offending files, so the fix is obvious", async () => {
    fixture();
    write("explore.tsx", PAGE);
    write("explore/index.tsx", PAGE);
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("explore.tsx");
    expect(error!.message).toContain(join("explore", "index.tsx"));
  });

  it("rejects two files that both handle the same method", async () => {
    fixture();
    write("explore.tsx", `${PAGE}\nexport const GET = () => 1;`);
    write("explore/index.ts", `export const GET = () => 2;`);
    await expect(scanRoutes(DIR)).rejects.toThrow(/GET/);
  });

  it("allows a page and a handler for one path from different files", async () => {
    fixture();
    // The classic pair. Disjoint capabilities are a merge, not a conflict.
    write("classic/index.tsx", PAGE);
    write("classic/index.ts", `export const GET = () => 1;`);
    const routes = await scanRoutes(DIR);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.hasPage).toBe(true);
    expect(Object.keys(routes[0]?.methods ?? {})).toEqual(["GET"]);
  });

  it("allows two files splitting different methods across one path", async () => {
    fixture();
    write("split/index.tsx", `${PAGE}\nexport const GET = () => 1;`);
    write("split/index.ts", `export const POST = () => 2;`);
    const routes = await scanRoutes(DIR);
    expect(Object.keys(routes[0]?.methods ?? {}).sort()).toEqual(["GET", "POST"]);
  });
});

describe("modules that fail to parse", () => {
  it("reports the failure rather than returning an empty table", async () => {
    fixture();
    write("broken.tsx", "export default function (");
    await expect(scanRoutes(DIR)).rejects.toThrow();
  });

  it("names the file that failed", async () => {
    fixture();
    write("broken.tsx", "export default function (");
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("broken.tsx");
  });

  it("fails even when other routes are healthy", async () => {
    fixture();
    write("healthy.tsx", PAGE);
    write("broken.tsx", "export default function (");
    await expect(scanRoutes(DIR)).rejects.toThrow(/broken\.tsx/);
  });

  it("does not fail for a module that would throw when imported", async () => {
    fixture();
    // Import-time failures now surface when a request imports the module.
    write("throws.tsx", `throw new Error("boom");\n${PAGE}`);
    expect((await scanRoutes(DIR)).map((r) => r.path)).toEqual(["/throws"]);
  });
});

describe("ambiguous filenames", () => {
  it("rejects a *.server.ts file directly under routes/", async () => {
    fixture();
    // The suffix marks a server-only helper that the client build stubs. A file
    // under routes/ is a route. A file that is both has no coherent meaning.
    write("explore.server.ts", `export const GET = () => 1;`);
    await expect(scanRoutes(DIR)).rejects.toThrow(/server/i);
  });

  it("names the offending file", async () => {
    fixture();
    write("explore.server.ts", `export const GET = () => 1;`);
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("explore.server.ts");
  });

  it("names the configured routes directory relative to the app", async () => {
    fixture();
    write("explore.server.ts", `export const GET = () => 1;`);
    const error = await scanRoutes(DIR, "src/routes").then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message).toContain("is under src/routes/");
    expect(error?.message).toContain("Move it out of src/routes/");
  });

  it("rejects .server.tsx as well", async () => {
    fixture();
    write("explore.server.tsx", PAGE);
    await expect(scanRoutes(DIR)).rejects.toThrow(/server/i);
  });

  it("allows a server module outside routes/", async () => {
    fixture();
    // Only files under the scanned directory are routes; helpers live above it
    // and are reached by import, not by URL.
    write("explore.tsx", PAGE);
    const routes = await scanRoutes(DIR);
    expect(routes).toHaveLength(1);
  });
});

describe("scanRoutes() - catch-all folders", () => {
  it("rejects a file under a [...slug] folder, naming the file", async () => {
    fixture();
    write("docs/[...slug]/edit.tsx", PAGE);
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message).toContain(join("docs", "[...slug]", "edit.tsx"));
    expect(error?.message).toContain("*slug");
  });

  it("accepts the index file of a [...slug] folder", async () => {
    fixture();
    write("docs/[...slug]/index.tsx", PAGE);
    const routes = await scanRoutes(DIR);
    expect(routes.map((route) => route.path)).toEqual(["/docs/*slug"]);
  });
});
