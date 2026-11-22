// PRD-160 task 2: what `fast build` does with the render-mode resolver. The route
// table it prints, the record of resolved modes it writes beside the build for
// `fast start`, and render.default, the switch that keeps ssr the default.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import type { RenderModeResolution } from "./resolved-render-mode";
import { _rememberRenderMode, isRenderMode } from "./resolved-render-mode";

export type RenderDefault = "auto" | "ssr";

/** Written to `.fast/dist`: each auto-resolved page, by project-relative file. */
export const RENDER_MODES_FILE = "render-modes.json";

/** render.default from fast.config.ts; validateFastConfig() has refused any other value. */
export function readRenderDefault(config: Record<string, unknown> | undefined): RenderDefault {
  const render = config?.render;
  const value = (render as { default?: unknown } | undefined)?.default;
  return Object.is(value, "ssr") ? "ssr" : "auto";
}

/** One resolved path of a page, as the table reads it. */
export interface TablePath extends RenderModeResolution {
  path: string;
}

export interface TablePage {
  /** The route as its file names it: `/posts/[slug]`. */
  route: string;
  paths: readonly TablePath[];
  /** render.default "ssr" kept this undeclared page from resolving. */
  off?: boolean;
}

export interface RouteTableRow {
  route: string;
  mode: string;
  why: string;
}

function whyOf(resolution: RenderModeResolution): string {
  if (resolution.source === "declared") return "declared";
  if (resolution.reason === undefined) return "auto";
  const at = resolution.at === undefined ? "" : ` (${resolution.at})`;
  // A render error's message can run to a paragraph: its first sentence names the cause.
  const reason = resolution.reason.split(/(?<=\.)\s/)[0] ?? resolution.reason;
  return `auto: ${reason}${at}`;
}

/** A row per page; a params() page whose paths resolved differently gets a row per path. */
export function routeTableRows(pages: readonly TablePage[]): RouteTableRow[] {
  const rows: RouteTableRow[] = [];
  for (const page of pages) {
    if (page.off === true) {
      rows.push({ route: page.route, mode: "ssr", why: 'render.default "ssr"' });
      continue;
    }
    const first = page.paths[0];
    if (first === undefined) continue;
    const agree = page.paths.every(
      (path) => path.mode === first.mode && whyOf(path) === whyOf(first),
    );
    if (agree) {
      rows.push({ route: page.route, mode: first.mode, why: whyOf(first) });
      continue;
    }
    for (const path of page.paths)
      rows.push({ route: path.path, mode: path.mode, why: whyOf(path) });
  }
  return rows;
}

const GAP = "   ";

/** The table, its first two columns padded to their widest cell. */
export function formatRouteTable(rows: readonly RouteTableRow[]): string {
  const header: RouteTableRow = { route: "Route", mode: "Mode", why: "Why" };
  const all = [header, ...rows];
  const routeWidth = Math.max(...all.map((row) => row.route.length));
  const modeWidth = Math.max(...all.map((row) => row.mode.length));
  return all
    .map(
      (row) =>
        `  ${row.route.padEnd(routeWidth)}${GAP}${row.mode.padEnd(modeWidth)}${GAP}${row.why}`,
    )
    .join("\n");
}

/** `/posts/:slug` as its file names it, `/posts/[slug]`; `*rest` is `[...rest]`. */
export function routeDisplay(pattern: string): string {
  return pattern
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) return `[${segment.slice(1)}]`;
      if (segment.startsWith("*")) return `[...${segment.slice(1) || "rest"}]`;
      return segment;
    })
    .join("/");
}

/** Writes each page's auto resolution, keyed by its file relative to the project. */
export function writeRenderModes(
  outDir: string,
  projectPath: string,
  resolved: ReadonlyMap<string, RenderModeResolution>,
): void {
  const record: Record<string, RenderModeResolution> = {};
  for (const [file, resolution] of resolved) {
    record[relative(projectPath, file).split("\\").join("/")] = resolution;
  }
  writeFileSync(join(outDir, RENDER_MODES_FILE), `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Reads the record a build wrote, so cachedRenderMode() answers with the build's
 * modes. Keyed both ways a server names a page: relative, as the manifest has it,
 * and absolute. Returns how many pages it read; a build from before PRD-160 has none.
 */
export function loadRenderModes(distDir: string, projectPath: string): number {
  const file = join(distDir, RENDER_MODES_FILE);
  if (!existsSync(file)) return 0;
  let record: unknown;
  try {
    record = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return 0;
  }
  if (record === null || typeof record !== "object") return 0;
  let count = 0;
  for (const [page, value] of Object.entries(record as Record<string, unknown>)) {
    const resolution = value as Partial<RenderModeResolution> | null;
    if (resolution === null || !isRenderMode(resolution.mode)) continue;
    const entry: RenderModeResolution = { mode: resolution.mode, source: "auto" };
    if (typeof resolution.reason === "string") entry.reason = resolution.reason;
    if (typeof resolution.at === "string") entry.at = resolution.at;
    _rememberRenderMode(page, entry);
    _rememberRenderMode(resolve(projectPath, page), entry);
    count++;
  }
  return count;
}
