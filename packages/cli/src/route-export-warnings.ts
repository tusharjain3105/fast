import { basename, relative, sep } from "node:path";

import { ROUTE_EXPORT_NAMES, ROUTE_EXPORTS } from "../../core/src/router/route-export-list";
import type { RouteFileInfo } from "../../core/src/router/scanner";

// A route file may export its own helpers, so only a name that looks like a mistyped route
// export warns: `renderMod`, `RenderMode`, `revalidte`. Anything further away is a helper.

const CANDIDATES = ROUTE_EXPORTS.map((entry) => entry.name).filter((name) => name !== "default");

/** Optimal string alignment distance: an adjacent swap counts as one edit. */
function editDistance(a: string, b: string): number {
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

// Method names are short and uppercase, so any edit makes an ordinary word: `read` is not `HEAD`.
function allowedDistance(known: string): number {
  if (Object.is(known, known.toUpperCase())) return 0;
  return known.length >= 8 ? 2 : 1;
}

/** The route export `name` was probably meant to be, or undefined when it reads as a helper. */
export function nearMissExport(name: string): string | undefined {
  if (ROUTE_EXPORT_NAMES.has(name)) return undefined;
  const lower = name.toLowerCase();
  let best: { name: string; distance: number } | undefined;
  for (const known of CANDIDATES) {
    const distance = editDistance(lower, known.toLowerCase());
    if (distance > allowedDistance(known)) continue;
    if (best === undefined || distance < best.distance) best = { name: known, distance };
  }
  return best?.name;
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
): (files: RouteFileInfo[]) => void {
  if (!unknownExportWarningsEnabled(config)) return () => {};
  const seen = new Set<string>();
  return (files) => noteUnknownExports(files, dir, seen, log, label);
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
    for (const name of file.exports.names) {
      if (name.startsWith("_")) continue;
      // A module-level query() is awaited during SSR under any name.
      if (Object.is(file.exports.calls[name], "query")) continue;
      const suggestion = nearMissExport(name);
      if (suggestion === undefined) continue;
      const key = `${file.filePath}\0${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const rel = relative(dir, file.filePath).split(sep).join("/");
      log(
        `[routes] ${label}/${rel} exports ${name}, which Fast does not read. ` +
          `Did you mean ${suggestion}?`,
      );
    }
  }
}
