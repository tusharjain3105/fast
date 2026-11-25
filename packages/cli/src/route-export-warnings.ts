import { basename, relative, sep } from "node:path";

import { ROUTE_EXPORT_NAMES, ROUTE_EXPORTS } from "../../core/src/router/route-export-list";
import type { RouteFileInfo, RouteIndex } from "../../core/src/router/scanner";

// A route file may export its own helpers, so only a name that looks like a mistyped route
// export warns: `renderMod`, `RenderMode`, `revalidte`. Anything further away is a helper.

const METHODS = new Set(
  ROUTE_EXPORTS.filter((entry) => entry.kind === "handler").map((entry) => entry.name),
);

// Methods are matched only through LOWERCASE_METHODS: one edit from a short uppercase name
// is another word, not a typo.
const CANDIDATES = ROUTE_EXPORTS.map((entry) => entry.name).filter(
  (name) => name !== "default" && !METHODS.has(name),
);

// `head` and `options` are ordinary words, so only these lowercase methods warn.
const LOWERCASE_METHODS = new Map(
  ["GET", "POST", "PUT", "PATCH", "DELETE"].map((method) => [method.toLowerCase(), method]),
);

// A case change elsewhere is a component or a type (`Loader`, `Title`), so only these warn.
const CASE_ONLY = new Map(
  ["renderMode", "revalidate", "pprPatchDelay", "navigation"].map((name) => [
    name.toLowerCase(),
    name,
  ]),
);

const ALL_LOWERCASE = new Set(
  ROUTE_EXPORTS.filter((entry) => entry.name !== "default").map((entry) =>
    entry.name.toLowerCase(),
  ),
);

/** Optimal string alignment distance: an adjacent swap counts as one edit. */
export function editDistance(a: string, b: string): number {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = Object.is(a[i - 1], b[j - 1]) ? 0 : 1;
      let best = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && Object.is(a[i - 1], b[j - 2]) && Object.is(a[i - 2], b[j - 1])) {
        best = Math.min(best, rows[i - 2][j - 2] + 1);
      }
      rows[i][j] = best;
    }
  }
  return rows[a.length][b.length];
}

/** The route export `name` was probably meant to be, or undefined when it reads as a helper. */
export function nearMissExport(name: string): string | undefined {
  if (ROUTE_EXPORT_NAMES.has(name)) return undefined;
  const method = LOWERCASE_METHODS.get(name);
  if (method !== undefined) return method;
  const lower = name.toLowerCase();
  if (ALL_LOWERCASE.has(lower)) return CASE_ONLY.get(lower);
  return CANDIDATES.find((known) => editDistance(name, known) <= 1);
}

/** On unless fast.config.ts sets `routes: { warnUnknownExports: false }`. */
export function unknownExportWarningsEnabled(config: Record<string, unknown> | undefined): boolean {
  const routes = config?.routes;
  if (typeof routes !== "object" || routes === null) return true;
  return !Object.is((routes as Record<string, unknown>).warnUnknownExports, false);
}

/** What `fast dev` and `fast build` call after each scan: a no-op when the config turns it off. */
export function createUnknownExportNotifier(
  config: Record<string, unknown> | undefined,
  dir: string,
  label: string,
  log: (line: string) => void,
): (index: Pick<RouteIndex, "files" | "helperFiles">) => void {
  if (!unknownExportWarningsEnabled(config)) return () => {};
  const seen = new Set<string>();
  return (index) =>
    noteUnknownExports([...index.files(), ...index.helperFiles()], dir, seen, log, label);
}

/** Logs each near-miss export once per file and name; `seen` carries that across rescans. */
export function noteUnknownExports(
  files: RouteFileInfo[],
  dir: string,
  seen: Set<string>,
  log: (line: string) => void,
  label: string = basename(dir),
): void {
  for (const file of files) {
    const rel = relative(dir, file.filePath).split(sep).join("/");
    for (const name of file.exports.names) {
      if (name.startsWith("_")) continue;
      if (name === "titleTemplate") {
        const key = `${file.filePath}\0${name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // Route<P> lists it so one type covers every export, but only a layout's is read.
        log(
          `[routes] ${label}/${rel} exports titleTemplate, which only applies in a _layout. ` +
            `Move it to a _layout.tsx, or export title instead.`,
        );
        continue;
      }
      // A module-level query() is awaited during SSR under any name.
      if (Object.is(file.exports.calls[name], "query")) continue;
      const suggestion = nearMissExport(name);
      if (suggestion === undefined) continue;
      const key = `${file.filePath}\0${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      log(
        `[routes] ${label}/${rel} exports ${name}, which Fast does not read. ` +
          `Did you mean ${suggestion}?`,
      );
    }
  }
}

// A repository's own documents, which a .md file under routes/ serves as a page (PRD-164).
const REPOSITORY_FILES = new Set([
  "readme",
  "changelog",
  "license",
  "contributing",
  "code_of_conduct",
]);

/** Logs once per file a README.md (and the like) under routes/, which is served as a page. */
export function noteStrayMarkdown(
  files: RouteFileInfo[],
  dir: string,
  seen: Set<string>,
  log: (line: string) => void,
  label: string = basename(dir),
): void {
  for (const file of files) {
    const name = basename(file.filePath);
    if (!name.endsWith(".md")) continue;
    const stem = name.slice(0, -".md".length);
    if (!REPOSITORY_FILES.has(stem.toLowerCase()) || seen.has(file.filePath)) continue;
    seen.add(file.filePath);
    const rel = relative(dir, file.filePath).split(sep).join("/");
    log(
      `[routes] ${label}/${rel} is served at ${file.routePath}; rename it to _${name} ` +
        "to keep it out of routes",
    );
  }
}
