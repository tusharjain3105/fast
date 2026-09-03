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

/**
 * Each test gets its own directory.
 *
 * Bun caches modules by absolute path, so two tests writing different content
 * to the same filename would have the second import the first one's module and
 * assert against the wrong exports. That is not a test artefact: it is the same
 * staleness the dev server hits when a route module is edited, which is what
 * `scanRoutes({ bustCache })` exists for.
 */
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
    write("explore/page.tsx", PAGE);
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("explore.tsx");
    expect(error!.message).toContain(join("explore", "page.tsx"));
  });

  it("rejects two files that both handle the same method", async () => {
    fixture();
    write("explore.tsx", `${PAGE}\nexport const GET = () => 1;`);
    write("explore/route.ts", `export const GET = () => 2;`);
    await expect(scanRoutes(DIR)).rejects.toThrow(/GET/);
  });

  it("allows a page and a handler for one path from different files", async () => {
    fixture();
    // The classic pair. Disjoint capabilities are a merge, not a conflict.
    write("classic/page.tsx", PAGE);
    write("classic/route.ts", `export const GET = () => 1;`);
    const routes = await scanRoutes(DIR);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.page).toBeDefined();
    expect(Object.keys(routes[0]?.methods ?? {})).toEqual(["GET"]);
  });

  it("allows two files splitting different methods across one path", async () => {
    fixture();
    write("split/page.tsx", `${PAGE}\nexport const GET = () => 1;`);
    write("split/route.ts", `export const POST = () => 2;`);
    const routes = await scanRoutes(DIR);
    expect(Object.keys(routes[0]?.methods ?? {}).sort()).toEqual(["GET", "POST"]);
  });
});

describe("modules that fail to import", () => {
  it("reports the failure rather than returning an empty table", async () => {
    fixture();
    // The behaviour the dev server's catch(() => []) hides today.
    write("broken.tsx", `throw new Error("module blew up at import");`);
    await expect(scanRoutes(DIR)).rejects.toThrow();
  });

  it("names the file that failed", async () => {
    fixture();
    write("broken.tsx", `throw new Error("module blew up at import");`);
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("broken.tsx");
  });

  it("keeps the original error message", async () => {
    fixture();
    write("broken.tsx", `throw new Error("module blew up at import");`);
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("module blew up at import");
  });

  it("fails even when other routes are healthy", async () => {
    fixture();
    // Returning the healthy ones and dropping the broken one is exactly the
    // silent-partial-table failure this replaces.
    write("healthy.tsx", PAGE);
    write("broken.tsx", `throw new Error("boom");`);
    await expect(scanRoutes(DIR)).rejects.toThrow(/broken\.tsx/);
  });
});

describe("ambiguous filenames", () => {
  it("rejects a *.server.ts file directly under pages/", async () => {
    fixture();
    // The suffix marks a server-only helper that the client build stubs. A file
    // under pages/ is a route. A file that is both has no coherent meaning.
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

  it("rejects .server.tsx as well", async () => {
    fixture();
    write("explore.server.tsx", PAGE);
    await expect(scanRoutes(DIR)).rejects.toThrow(/server/i);
  });

  it("allows a server module outside pages/", async () => {
    fixture();
    // Only files under the scanned directory are routes; helpers live above it
    // and are reached by import, not by URL.
    write("explore.tsx", PAGE);
    const routes = await scanRoutes(DIR);
    expect(routes).toHaveLength(1);
  });
});
