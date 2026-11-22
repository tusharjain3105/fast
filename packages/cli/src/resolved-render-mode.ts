// A page's resolved render mode (PRD-160), without what resolving it imports: the
// Studio route list and the MCP tools read it here and never render a page.

import type { RenderMode } from "../../core/src/router/routes";

export interface RenderModeResolution {
  mode: RenderMode;
  /** `declared`: the page exports `renderMode`. `auto`: Fast resolved it. */
  source: "declared" | "auto";
  /** Why auto chose ssr: the first blocking read or load. */
  reason?: string;
  /** Where that read or load is, as an app-relative `file:line`, when known. */
  at?: string;
}

const RENDER_MODES = new Set<unknown>(["ssr", "static", "isr", "ppr"]);

export function isRenderMode(value: unknown): value is RenderMode {
  return RENDER_MODES.has(value);
}

/** A page's `renderMode` export as a resolution, or null when it declares none. */
export function declaredRenderMode(exported: unknown): RenderModeResolution | null {
  if (exported === undefined || exported === null) return null;
  if (isRenderMode(exported)) return { mode: exported, source: "declared" };
  // Not a mode Fast knows: rendered per request, as the server does today.
  return { mode: "ssr", source: "declared", reason: `unknown renderMode ${String(exported)}` };
}

// What the serving paths answer before anything resolved the page: today's default.
const NOT_RESOLVED: RenderModeResolution = {
  mode: "ssr",
  source: "auto",
  reason: "not resolved yet",
};

// Keyed by page file. Filled by resolveRenderMode(); the dev server's watcher
// forgets a page when it, a layout or an import changes.
const resolved = new Map<string, RenderModeResolution>();
// A params() page's listed paths, each with its own resolution, by page file.
const resolvedPaths = new Map<string, ReadonlyMap<string, RenderModeResolution>>();

/** Records a page's auto resolution for cachedRenderMode(). Internal to the resolver. */
export function _rememberRenderMode(pageFile: string, resolution: RenderModeResolution): void {
  resolved.set(pageFile, resolution);
}

/** Records the resolution of each listed path of a params() page. Internal to the resolver. */
export function _rememberPathModes(
  pageFile: string,
  paths: ReadonlyMap<string, RenderModeResolution>,
): void {
  resolvedPaths.set(pageFile, paths);
}

/** Drops a page's remembered resolution, or every one with no argument. */
export function forgetRenderMode(pageFile?: string): void {
  if (pageFile === undefined) {
    resolved.clear();
    resolvedPaths.clear();
    return;
  }
  resolved.delete(pageFile);
  resolvedPaths.delete(pageFile);
}

/**
 * The mode to show or serve for a page without rendering it: the declared mode,
 * else the last auto resolution of `path` when the page's params() listed it, else
 * of the page, else ssr until one runs.
 */
export function cachedRenderMode(
  pageFile: string,
  exported: unknown,
  path?: string,
): RenderModeResolution {
  const declared = declaredRenderMode(exported);
  if (declared !== null) return declared;
  const forPath = path === undefined ? undefined : resolvedPaths.get(pageFile)?.get(path);
  return forPath ?? resolved.get(pageFile) ?? { ...NOT_RESOLVED };
}
