import { isAbsolute, join, relative } from "node:path";

import type { HttpMethod } from "../../core/src/router/routes";
import { type ScannedRouteEntry, scanRoutes, scanWebSockets } from "../../core/src/router/scanner";

/**
 * One route table, built two ways: from a parse of `pages/` in dev, and from the
 * manifest a build emitted in production. Both produce this shape so the
 * dispatch cannot behave differently in one environment than the other.
 *
 * The table names files, never functions: a module is imported only when a
 * request needs one of its exports (PRD-74).
 */

export interface RouteEntry {
  path: string;
  /** The page module when there is one, else the sole contributor. */
  file: string;
  files: string[];
  hasPage: boolean;
  hasLoader: boolean;
  socketFile: string | undefined;
  navigation: string | undefined;
  /** Method name to the file that exports it. */
  methods: Partial<Record<HttpMethod, string>>;
}

export interface SocketEntry {
  path: string;
  file: string;
}

export interface RouteTable {
  routes: RouteEntry[];
  sockets: SocketEntry[];
}

/** Bumped whenever the emitted shape changes, so an old build is refused by name. */
export const MANIFEST_VERSION = 2;

export interface RouteManifestEntry {
  path: string;
  /** Project-relative. An absolute path here is a build-machine path. */
  file: string;
  files: string[];
  hasPage: boolean;
  hasLoader: boolean;
  socketFile?: string;
  navigation?: string;
  methods: Partial<Record<HttpMethod, string>>;
}

export interface RouteManifest {
  version: number;
  routes: RouteManifestEntry[];
  sockets: SocketEntry[];
}

export type ModuleLoader = (file: string) => Promise<Record<string, unknown>>;

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManifestError";
  }
}

export function tableFromEntries(entries: ScannedRouteEntry[], sockets: SocketEntry[]): RouteTable {
  return {
    routes: entries.map((entry) => ({
      path: entry.path,
      file: entry.filePath,
      files: entry.filePaths,
      hasPage: entry.hasPage,
      hasLoader: entry.hasLoader,
      socketFile: entry.socketFile,
      navigation: entry.navigation,
      methods: entry.methods,
    })),
    sockets,
  };
}

/** Parses a `pages/` directory. Used by `fast build` and tests. */
export async function fromScan(pagesDir: string): Promise<RouteTable> {
  const sockets = scanWebSockets(pagesDir).map((s) => ({ path: s.path, file: s.filePath }));
  return tableFromEntries(await scanRoutes(pagesDir), sockets);
}

export function manifestFor(table: RouteTable, projectRoot: string): RouteManifest {
  const rel = (file: string): string => relative(projectRoot, file);
  return {
    version: MANIFEST_VERSION,
    routes: table.routes.map((route) => {
      const methods: Partial<Record<HttpMethod, string>> = {};
      for (const [method, file] of Object.entries(route.methods) as [HttpMethod, string][]) {
        methods[method] = rel(file);
      }
      return {
        path: route.path,
        file: rel(route.file),
        files: route.files.map(rel),
        hasPage: route.hasPage,
        hasLoader: route.hasLoader,
        ...(route.socketFile === undefined ? {} : { socketFile: rel(route.socketFile) }),
        ...(route.navigation === undefined ? {} : { navigation: route.navigation }),
        methods,
      };
    }),
    sockets: table.sockets.map((socket) => ({ path: socket.path, file: rel(socket.file) })),
  };
}

function assertRelative(file: string, owner: string): void {
  if (!isAbsolute(file)) return;
  throw new ManifestError(
    `${owner} has an absolute path in the manifest (${file}). Manifest paths are ` +
      `project-relative so a build made on one machine runs on another.`,
  );
}

/** Rebuilds the table from a manifest. Used by `fast start`. Imports nothing. */
export function fromManifest(manifest: RouteManifest): RouteTable {
  if (manifest.version !== MANIFEST_VERSION) {
    throw new ManifestError(
      `This build's route manifest is version ${manifest.version}, and this ` +
        `version of Fast reads version ${MANIFEST_VERSION}. Rebuild the app.`,
    );
  }
  const routes: RouteEntry[] = manifest.routes.map((entry) => {
    const owner = `Route ${entry.path}`;
    for (const file of [entry.file, ...entry.files, ...Object.values(entry.methods)]) {
      if (file !== undefined) assertRelative(file, owner);
    }
    if (entry.socketFile !== undefined) assertRelative(entry.socketFile, owner);
    return {
      path: entry.path,
      file: entry.file,
      files: entry.files,
      hasPage: entry.hasPage,
      hasLoader: entry.hasLoader,
      socketFile: entry.socketFile,
      navigation: entry.navigation,
      methods: entry.methods,
    };
  });
  const sockets = manifest.sockets.map((socket) => {
    assertRelative(socket.file, `Socket ${socket.path}`);
    return { path: socket.path, file: socket.file };
  });
  return { routes, sockets };
}

/** Imports from disk relative to a project, for tests and a non-bundled start. */
export function dynamicLoader(projectRoot: string): ModuleLoader {
  return async (file) => (await import(join(projectRoot, file))) as Record<string, unknown>;
}

/**
 * Dev imports: one cache-busting generation shared by every module, bumped by
 * the watcher, so an edit is picked up and an unchanged module is not re-run
 * per request.
 */
export function devLoader(generation: () => number): ModuleLoader {
  return async (file) => (await import(`${file}?v=${generation()}`)) as Record<string, unknown>;
}

/** A built server reaches modules only through the manifest's static-import closures. */
export function manifestLoader(
  routes: { modules?: { file: string; load: () => unknown }[] }[],
): ModuleLoader {
  const byFile = new Map<string, () => unknown>();
  for (const route of routes) for (const mod of route.modules ?? []) byFile.set(mod.file, mod.load);
  return async (file) => {
    const load = byFile.get(file);
    if (load === undefined) throw new Error(`Route manifest has no module for ${file}`);
    return (await load()) as Record<string, unknown>;
  };
}

export async function loadExport(load: ModuleLoader, file: string, name: string): Promise<unknown> {
  const module = await load(file);
  if (!(name in module)) {
    throw new Error(
      `${file} does not export ${name}. The route table says it does, so the file ` +
        `changed since it was scanned.`,
    );
  }
  return module[name];
}

/**
 * What the scan found that the manifest does not carry, checked per capability:
 * a route present but missing its POST is as broken as one missing entirely.
 */
export function missingFromManifest(table: RouteTable, manifest: RouteManifest): string[] {
  const missing: string[] = [];
  const byPath = new Map(manifest.routes.map((route) => [route.path, route]));
  for (const route of table.routes) {
    const entry = byPath.get(route.path);
    if (entry === undefined) {
      missing.push(route.path);
      continue;
    }
    if (route.hasPage && !entry.hasPage) missing.push(`${route.path} (page)`);
    if (route.hasLoader && !entry.hasLoader) missing.push(`${route.path} (loader)`);
    if (route.socketFile !== undefined && entry.socketFile === undefined) {
      missing.push(`${route.path} (socket)`);
    }
    for (const method of Object.keys(route.methods)) {
      if (entry.methods[method as HttpMethod] === undefined)
        missing.push(`${method} ${route.path}`);
    }
  }
  const sockets = new Set(manifest.sockets.map((socket) => socket.path));
  for (const socket of table.sockets) {
    if (!sockets.has(socket.path)) missing.push(`${socket.path} (websocket)`);
  }
  return missing;
}
