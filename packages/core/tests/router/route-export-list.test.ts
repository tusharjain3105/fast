import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  ROUTE_EXPORT_NAMES,
  ROUTE_EXPORTS,
  type RouteExportName,
} from "../../src/router/route-export-list";
import type { Route } from "../../src/router/route-type";

const REPO = join(import.meta.dir, "..", "..", "..", "..");

function source(rel: string): string {
  return readFileSync(join(REPO, rel), "utf8");
}

function matchesOf(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] ?? "");
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(REPO, dir), { recursive: true, encoding: "utf8" })
    .filter((rel) => /\.(ts|tsx)$/.test(rel) && !rel.endsWith(".d.ts"))
    .map((rel) => join(dir, rel));
}

// Reads through a variable named for a module that are not route exports.
const NOT_ROUTE_EXPORTS = new Set([
  // A build manifest's module records: `{ file, load }`.
  "file",
  "load",
  // The registry the HMR transform adds to every compiled module.
  "__fastComponents",
  // String methods, on a variable holding a module path.
  "length",
  "slice",
  "split",
]);

const MODULE_VARIABLE = "(?:metaModule|mod|module|pageModule|layoutModule|routeModule)";

// Every read of a route module's exports in the CLI and core: by property, by destructuring,
// or from the export names the scanner parsed.
function exportsReadByFast(): Set<string> {
  const moduleReads = new RegExp(`(?<![\\w$.-])${MODULE_VARIABLE}\\.([A-Za-z_$][\\w$]*)`, "g");
  const destructured = new RegExp(
    `(?:const|let)\\s*\\{([^}]*)\\}\\s*=\\s*(?:await\\s+)?${MODULE_VARIABLE}\\b`,
    "g",
  );
  const parsedReads = /names\.(?:has|includes)\("([^"]+)"\)/g;
  const literalReads = /literals\.([A-Za-z_$][\w$]*)/g;
  const read = new Set<string>();

  for (const file of [...sourceFiles("packages/cli/src"), ...sourceFiles("packages/core/src")]) {
    const text = source(file);
    for (const name of matchesOf(text, moduleReads)) read.add(name);
    for (const names of matchesOf(text, destructured)) {
      for (const part of names.split(",")) {
        const name = part.split(/[:=]/)[0]?.replace("...", "").trim() ?? "";
        if (name !== "") read.add(name);
      }
    }
    for (const name of matchesOf(text, parsedReads)) read.add(name);
    for (const name of matchesOf(text, literalReads)) read.add(name);
  }
  const methods = /const HTTP_METHODS[^=]*=\s*\[([^\]]*)\]/.exec(
    source("packages/core/src/router/scanner.ts"),
  );
  for (const name of matchesOf(methods?.[1] ?? "", /"([A-Z]+)"/g)) read.add(name);
  for (const name of NOT_ROUTE_EXPORTS) read.delete(name);
  return read;
}

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// ---------------------------------------------------------------------------
// Task 1: one list of route exports, and the Route type built from it
// ---------------------------------------------------------------------------

describe("ROUTE_EXPORTS - the list matches what Fast reads", () => {
  it("lists every export the CLI and core read from a route module", () => {
    const unlisted = [...exportsReadByFast()].filter((name) => !ROUTE_EXPORT_NAMES.has(name));
    expect(unlisted).toEqual([]);
  });

  it("lists nothing that Fast no longer reads", () => {
    const read = exportsReadByFast();
    const stale = ROUTE_EXPORTS.map((entry) => entry.name).filter((name) => !read.has(name));
    expect(stale).toEqual([]);
  });

  it("names each export once", () => {
    expect(ROUTE_EXPORT_NAMES.size).toBe(ROUTE_EXPORTS.length);
  });
});

describe("Route - one documented member per listed export", () => {
  it("has exactly the listed names as members", () => {
    const sameKeys: Equal<keyof Route, RouteExportName> = true;
    expect(sameKeys).toBe(true);
  });

  it("documents each member with its default from the list", () => {
    const text = source("packages/core/src/router/route-type.ts");
    const undocumented = ROUTE_EXPORTS.filter((entry) => {
      const member = new RegExp(`\\*/\\s*(?:readonly\\s+)?${entry.name}\\??[(:]`);
      const at = text.search(member);
      if (at === -1) return true;
      const doc = text.slice(text.lastIndexOf("/**", at), at);
      return !doc.includes(`Default: ${entry.defaultValue}`);
    });
    expect(undocumented.map((entry) => entry.name)).toEqual([]);
  });

  it("is exported from @fast/core as a type", () => {
    expect(source("packages/core/src/index.ts")).toMatch(/export type \{[^}]*\bRoute\b[^}]*\}/);
  });

  it("marks guard deprecated in the list and in the type", () => {
    const guard = ROUTE_EXPORTS.find((entry) => entry.name === "guard");
    expect(guard?.deprecated).toBe(true);
    const text = source("packages/core/src/router/route-type.ts");
    const at = text.search(/\*\/\s*guard\?/);
    expect(text.slice(text.lastIndexOf("/**", at), at)).toContain("@deprecated");
  });
});

// ---------------------------------------------------------------------------
// Task 4: the docs table is the list
// ---------------------------------------------------------------------------

const DOC = "docs/routing/export-based-routing.mdx";

function expectedTable(): string {
  const rows = ROUTE_EXPORTS.map(
    (entry) => `| \`${entry.name}\` | ${entry.type} | ${entry.defaultValue} | ${entry.summary} |`,
  );
  return ["| Export | Type | Default | What it does |", "|---|---|---|---|", ...rows].join("\n");
}

describe("docs - the Route exports reference table", () => {
  it("matches ROUTE_EXPORTS row for row", () => {
    const text = source(DOC);
    const start = text.indexOf("| Export | Type | Default | What it does |");
    expect(start).toBeGreaterThan(-1);
    const end = text.indexOf("\n\n", start);
    expect(text.slice(start, end === -1 ? undefined : end)).toBe(expectedTable());
  });

  it("shows the Route type and drops the named Page export Fast never read", () => {
    const text = source(DOC);
    expect(text).toContain("### Route exports");
    expect(text).toContain('import type { Route } from "@fast/core"');
    expect(text).not.toContain("export const Page");
  });
});
