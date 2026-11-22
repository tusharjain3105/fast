// Route Explorer data collection. Normalizes the dev server's existing scanner
// output (pages, route handlers, socket exports) into a flat, UI-friendly list.

import type { HttpMethod, RenderMode } from "../../../core/src/router/routes";
import { cachedRenderMode, modeSource, renderModeLabel } from "../resolved-render-mode";

export type RouteKind = "page" | "api" | "ws";

export interface StudioRoute {
  path: string;
  kind: RouteKind;
  paramNames: string[];
  filePath: string;
  // Pages only:
  renderMode?: RenderMode;
  // False when the page has no renderMode export: Fast resolves it (PRD-160).
  renderModeDeclared?: boolean;
  // declared, auto, or resolving (served ssr until the first resolution lands).
  renderModeSource?: "declared" | "auto" | "resolving";
  // "static (auto)", "ssr (declared)", "resolving".
  renderModeLabel?: string;
  // Why auto chose ssr, and where, as an app-relative file:line.
  renderModeReason?: string;
  renderModeAt?: string;
  hasGuard?: boolean;
  serverNav?: boolean;
  // API routes only:
  methods?: HttpMethod[];
  // WebSocket routes only:
  wsConnections?: number;
}

interface PageMeta {
  renderMode?: RenderMode;
  navigation?: string;
  hasGuard?: boolean;
}

export interface RouteCollectionInput {
  pages: Array<{ path: string; filePath: string }>;
  apiHandlers: Array<{ path: string; method: HttpMethod; filePath: string }>;
  wsRoutes: Array<{ path: string; filePath: string }>;
  // Live ws connection counts keyed by route path.
  wsConnectionCounts?: Record<string, number>;
  // Per-page metadata keyed by filePath (gathered by importing the page module).
  pageMeta?: Record<string, PageMeta>;
}

// HTTP method display order — stable, request-line conventional.
const METHOD_ORDER: readonly HttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
];

/**
 * Extract param names from a router path. `:id` → "id", a trailing `*name` catch-all gives name, a bare `*` gives slug.
 */
export function paramNamesFromPath(path: string): string[] {
  const names: string[] = [];
  for (const segment of path.split("/")) {
    if (segment.startsWith(":")) names.push(segment.slice(1));
    else if (segment.startsWith("*")) names.push(segment.slice(1) || "slug");
  }
  return names;
}

/**
 * Build the normalized Studio route list from injected scanner output. Pure — the
 * caller supplies live data (scan results, ws counts, imported page meta).
 */
export function collectRoutes(input: RouteCollectionInput): StudioRoute[] {
  const result: StudioRoute[] = [];

  for (const page of input.pages) {
    const meta = input.pageMeta?.[page.filePath];
    const resolution = cachedRenderMode(page.filePath, meta?.renderMode);
    result.push({
      path: page.path,
      kind: "page",
      paramNames: paramNamesFromPath(page.path),
      filePath: page.filePath,
      renderMode: resolution.mode,
      renderModeDeclared: meta?.renderMode !== undefined,
      renderModeSource: modeSource(resolution),
      renderModeLabel: renderModeLabel(resolution),
      ...(resolution.reason === undefined ? {} : { renderModeReason: resolution.reason }),
      ...(resolution.at === undefined ? {} : { renderModeAt: resolution.at }),
      hasGuard: meta?.hasGuard ?? false,
      serverNav: meta?.navigation === "server",
    });
  }

  // Group API handlers by path → one route entry with all its methods.
  const apiByPath = new Map<string, { methods: Set<HttpMethod>; filePath: string }>();
  for (const handler of input.apiHandlers) {
    const entry = apiByPath.get(handler.path) ?? { methods: new Set(), filePath: handler.filePath };
    entry.methods.add(handler.method);
    apiByPath.set(handler.path, entry);
  }
  for (const [path, entry] of apiByPath) {
    result.push({
      path,
      kind: "api",
      paramNames: paramNamesFromPath(path),
      filePath: entry.filePath,
      methods: METHOD_ORDER.filter((m) => entry.methods.has(m)),
    });
  }

  for (const ws of input.wsRoutes) {
    result.push({
      path: ws.path,
      kind: "ws",
      paramNames: paramNamesFromPath(ws.path),
      filePath: ws.filePath,
      wsConnections: input.wsConnectionCounts?.[ws.path] ?? 0,
    });
  }

  return result;
}
