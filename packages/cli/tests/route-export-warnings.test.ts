import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import {
  createUnknownExportNotifier,
  nearMissExport,
  noteUnknownExports,
  unknownExportWarningsEnabled,
} from "../src/route-export-warnings";

// PRD-109 FR4: a route export one typo away from a name Fast reads warns once, with the fix.

const REPO = join(import.meta.dir, "..", "..", "..");
const created: string[] = [];

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

function appWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "fast-route-warn-"));
  created.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, "routes", rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return join(dir, "routes");
}

function warningsFor(routesDir: string, seen = new Set<string>()): string[] {
  const lines: string[] = [];
  const index = createRouteIndex(routesDir, "routes");
  noteUnknownExports([...index.files(), ...index.helperFiles()], routesDir, seen, (line) =>
    lines.push(line),
  );
  return lines;
}

// ---------------------------------------------------------------------------
// Task 3: the near-miss warning
// ---------------------------------------------------------------------------

describe("nearMissExport() - the closest name Fast reads", () => {
  it("suggests the export for a typo or a case-only difference", () => {
    expect(nearMissExport("renderMod")).toBe("renderMode");
    expect(nearMissExport("RenderMode")).toBe("renderMode");
    expect(nearMissExport("revalidte")).toBe("revalidate");
    expect(nearMissExport("revaldiate")).toBe("revalidate");
    expect(nearMissExport("pprPatchDelays")).toBe("pprPatchDelay");
    expect(nearMissExport("loaders")).toBe("loader");
    expect(nearMissExport("Revalidate")).toBe("revalidate");
    expect(nearMissExport("navigaton")).toBe("navigation");
    expect(nearMissExport("get")).toBe("GET");
    expect(nearMissExport("post")).toBe("POST");
    expect(nearMissExport("put")).toBe("PUT");
    expect(nearMissExport("patch")).toBe("PATCH");
    expect(nearMissExport("delete")).toBe("DELETE");
  });

  it("allows at most one edit, whatever the length", () => {
    expect(nearMissExport("rendrMod")).toBeUndefined();
    expect(nearMissExport("revaldate")).toBe("revalidate");
    expect(nearMissExport("revldate")).toBeUndefined();
  });

  it("leaves ordinary helper names alone", () => {
    for (const name of [
      "loadArticles",
      "articlesQuery",
      "helper",
      "Page",
      "page",
      "handler",
      "secretHelper",
      "data",
      "read",
      "set",
      "PUSH",
      "config",
      "meta",
      "validate",
      "Loader",
      "Socket",
      "Title",
      "Post",
      "Get",
      "head",
      "options",
    ]) {
      expect(nearMissExport(name)).toBeUndefined();
    }
  });

  it("never flags a name Fast reads", () => {
    expect(nearMissExport("renderMode")).toBeUndefined();
    expect(nearMissExport("GET")).toBeUndefined();
  });
});

describe("noteUnknownExports() - fast dev and fast build", () => {
  it("warns naming the file, the export and the suggestion", () => {
    const routes = appWith({
      "blog/index.tsx": `export const renderMod = "static";
export default function Blog() { return null; }
`,
    });
    expect(warningsFor(routes)).toEqual([
      "[routes] routes/blog/index.tsx exports renderMod, which Fast does not read. " +
        "Did you mean renderMode?",
    ]);
  });

  it("warns once that a page's titleTemplate only applies in a _layout (PRD-125)", () => {
    const routes = appWith({
      "_layout.tsx": `export const titleTemplate = "%s | Site";
export default function Root(props: { children: unknown }) { return props.children; }
`,
      "about.tsx": `export const titleTemplate = "%s | About";
export default function About() { return null; }
`,
    });
    const seen = new Set<string>();
    expect(warningsFor(routes, seen)).toEqual([
      "[routes] routes/about.tsx exports titleTemplate, which only applies in a _layout. " +
        "Move it to a _layout.tsx, or export title instead.",
    ]);
    expect(warningsFor(routes, seen)).toEqual([]);
  });

  it("warns for a file whose only exports are misspelled methods", () => {
    const routes = appWith({
      "api/x.ts": `export function get() { return 1; }
`,
    });
    expect(warningsFor(routes)).toEqual([
      "[routes] routes/api/x.ts exports get, which Fast does not read. Did you mean GET?",
    ]);
  });

  it("keeps a helper file in helperFiles() until a fix makes it a route", () => {
    const routes = appWith({ "api/x.ts": "export function get() { return 1; }\n" });
    const index = createRouteIndex(routes, "routes");
    const file = join(routes, "api", "x.ts");
    expect(index.helperFiles().map((info) => info.filePath)).toEqual([file]);
    writeFileSync(file, "export function GET() { return 1; }\n");
    index.update(file);
    expect(index.helperFiles()).toEqual([]);
    expect(index.files().map((info) => info.filePath)).toEqual([file]);
  });

  it("warns once per file and export across rescans", () => {
    const routes = appWith({
      "a.tsx": `export const revalidte = 60;
export default function A() { return null; }
`,
    });
    const seen = new Set<string>();
    expect(warningsFor(routes, seen)).toHaveLength(1);
    expect(warningsFor(routes, seen)).toEqual([]);
  });

  it("skips _ exports, type-only exports, query() exports and helpers", () => {
    const routes = appWith({
      "a.tsx": `import { query } from "@fast/core";
export const _renderMod = "static";
export type RenderMode = "static";
export interface Title { text: string }
export const loaders = query(() => [1]);
export function loadArticles() { return []; }
export default function A() { return null; }
`,
    });
    expect(warningsFor(routes)).toEqual([]);
  });

  it("is on unless fast.config.ts sets routes.warnUnknownExports to false", () => {
    expect(unknownExportWarningsEnabled(undefined)).toBe(true);
    expect(unknownExportWarningsEnabled({})).toBe(true);
    expect(unknownExportWarningsEnabled({ routes: {} })).toBe(true);
    expect(unknownExportWarningsEnabled({ routes: { warnUnknownExports: true } })).toBe(true);
    expect(unknownExportWarningsEnabled({ routes: { warnUnknownExports: false } })).toBe(false);
  });

  it("logs nothing through the notifier when the config turns it off", () => {
    const routes = appWith({
      "a.tsx": `export const renderMod = "static";
export default function A() { return null; }
`,
    });
    const files = createRouteIndex(routes, "routes");
    const lines: string[] = [];
    const off = createUnknownExportNotifier(
      { routes: { warnUnknownExports: false } },
      routes,
      "routes",
      (line) => lines.push(line),
    );
    off(files);
    expect(lines).toEqual([]);
    const on = createUnknownExportNotifier(undefined, routes, "routes", (line) => lines.push(line));
    on(files);
    on(files);
    expect(lines).toHaveLength(1);
  });

  it("finds nothing to warn about in the repo's own apps and templates", () => {
    const templates = join(REPO, "packages/create-fast/templates");
    const apps = [
      join(REPO, "tests/e2e/fixture-app/routes"),
      join(REPO, "apps/starters/blog/routes"),
      join(REPO, "apps/website/routes"),
      join(REPO, "apps/landing-v2/routes"),
      ...readdirSync(templates)
        .map((name) => join(templates, name, "routes"))
        .filter((dir) => existsSync(dir)),
    ];
    for (const app of apps) expect(warningsFor(app)).toEqual([]);
  });
});
