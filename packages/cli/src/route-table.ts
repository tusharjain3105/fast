import { isAbsolute, join, relative } from "node:path";

import type { HttpMethod, RouteHandler } from "../../core/src/router/routes";
import { scanRoutes, scanWebSockets } from "../../core/src/router/scanner";

/**
 * One route table, built two ways.
 *
 * The dev server walks `pages/` and imports each module. A built server has no
 * `pages/` directory beside it, so it reads a manifest the build emitted. Those
 * two paths must produce the same thing, because everything downstream, the
 * dispatch, the request discrimination, the 405 with `Allow`, reads this shape.
 *
 * Keeping them as one shape is the whole point of this module. The alternative,
 * two dispatchers kept in sync by hand, is how dual-response GET and
 * Sec-Fetch-Dest discrimination ended up working in dev and silently not in
 * production: a feature can land on one path and nothing notices.
 */

// oxlint-disable-next-line typescript/no-explicit-any -- page components receive dynamic params
type AnyPage = (props: any) => unknown;

export interface RouteEntry {
  path: string;
  /** Present when the module has a default export. */
  page?: AnyPage;
  methods: Partial<Record<HttpMethod, RouteHandler["handler"]>>;
  /** Module that supplies the page, or the sole contributor. */
  file: string;
  /**
   * Every module contributing to this path.
   *
   * A path can legitimately have more than one: `page.tsx` alongside
   * `route.ts` is the classic pair. Recording only one loses the other's
   * exports when the table is rebuilt from a manifest, which is exactly how
   * the first version of this dropped a DELETE handler.
   */
  files: string[];
}

export interface SocketEntry {
  path: string;
  file: string;
}

export interface RouteTable {
  routes: RouteEntry[];
  sockets: SocketEntry[];
}

/**
 * Manifest format version.
 *
 * Bumped whenever the emitted shape changes. A server meeting a version it does
 * not know refuses by name, rather than failing later on a field that is
 * missing for reasons nobody can see from the error.
 */
export const MANIFEST_VERSION = 1;

export interface RouteManifestEntry {
  path: string;
  /** Project-relative. An absolute path here is a build-machine path. */
  files: string[];
  hasPage: boolean;
  /**
   * Which of `files` supplies the page. Absent from manifests built before it
   * existed, which fall back to files[0]; that guessed wrong for a route.ts
   * listed before its page.tsx.
   */
  pageFile?: string;
  methods: HttpMethod[];
}

export interface RouteManifest {
  version: number;
  routes: RouteManifestEntry[];
  sockets: { path: string; file: string }[];
}

/** Builds the table by walking a `pages/` directory. Used by `fast dev`. */
export async function fromScan(pagesDir: string): Promise<RouteTable> {
  const scanned = await scanRoutes(pagesDir, { bustCache: false });
  return {
    routes: scanned.map((entry) => ({
      path: entry.path,
      page: entry.page as AnyPage | undefined,
      methods: entry.methods,
      file: entry.filePath,
      files: entry.filePaths,
    })),
    sockets: scanWebSockets(pagesDir).map((s) => ({ path: s.path, file: s.filePath })),
  };
}

/** The manifest that would reproduce this table, with paths relative to `projectRoot`. */
export function manifestFor(table: RouteTable, projectRoot: string): RouteManifest {
  const rel = (file: string) => relative(projectRoot, file);
  return {
    version: MANIFEST_VERSION,
    routes: table.routes.map((route) => ({
      path: route.path,
      files: route.files.map(rel),
      hasPage: route.page !== undefined,
      ...(route.page === undefined ? {} : { pageFile: rel(route.file) }),
      methods: Object.keys(route.methods).sort() as HttpMethod[],
    })),
    sockets: table.sockets.map((socket) => ({ path: socket.path, file: rel(socket.file) })),
  };
}

/**
 * Turns a project-relative manifest path into the module it names.
 *
 * The generated manifest is a module with static imports, so the bundler
 * includes every handler and the standalone binary works. Passing the loader in
 * rather than importing by path here is what allows that: a bundled server has
 * no source tree to import from, and only the generated module knows how to
 * reach its own statically-imported handlers.
 */
export type ModuleLoader = (relativeFile: string) => Promise<Record<string, unknown>>;

/** A loader that imports from disk, for `fast start` in a project directory. */
export function dynamicLoader(projectRoot: string): ModuleLoader {
  return async (relativeFile) =>
    (await import(join(projectRoot, relativeFile))) as Record<string, unknown>;
}

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManifestError";
  }
}

/** Rebuilds the table from a manifest. Used by `fast start`. */
export async function fromManifest(
  manifest: RouteManifest,
  load: ModuleLoader,
): Promise<RouteTable> {
  if (manifest.version !== MANIFEST_VERSION) {
    throw new ManifestError(
      `This build's route manifest is version ${manifest.version}, and this ` +
        `version of Fast reads version ${MANIFEST_VERSION}. Rebuild the app.`,
    );
  }

  const routes: RouteEntry[] = [];
  for (const entry of manifest.routes) {
    const methods: RouteEntry["methods"] = {};
    let page: AnyPage | undefined;
    let pageFile: string | undefined;
    const files: string[] = [];

    // Merged the same way the scan merges: a path may be served by several
    // files with disjoint capabilities.
    for (const relFile of entry.files) {
      if (isAbsolute(relFile)) {
        throw new ManifestError(
          `Route ${entry.path} has an absolute path in the manifest (${relFile}). ` +
            `Manifest paths are project-relative so a build made on one machine ` +
            `runs on another.`,
        );
      }
      files.push(relFile);
      const module = await load(relFile);

      for (const method of entry.methods) {
        const handler = module[method];
        if (typeof handler === "function" && methods[method] === undefined) {
          methods[method] = handler as RouteHandler["handler"];
        }
      }
      if (entry.hasPage && page === undefined && typeof module.default === "function") {
        page = module.default as AnyPage;
        pageFile = relFile;
      }
    }

    routes.push({ path: entry.path, page, methods, file: pageFile ?? files[0] ?? "", files });
  }

  const sockets: SocketEntry[] = manifest.sockets.map((socket) => {
    if (isAbsolute(socket.file)) {
      throw new ManifestError(
        `Socket ${socket.path} has an absolute path in the manifest (${socket.file}).`,
      );
    }
    return { path: socket.path, file: socket.file };
  });

  return { routes, sockets };
}

/**
 * What the scan found that the manifest does not carry.
 *
 * The production 404s all had one cause: the manifest was built from
 * `scanPages`, which matches `.tsx`, so every handler-only module under
 * `pages/api` was invisible and simply never appeared. The end-to-end suite
 * catches that at run time; this catches it at build time, where the message
 * can name the route and the fix is obvious.
 *
 * Checked per capability rather than per path. A route present but missing its
 * POST is as broken as one missing entirely, and considerably harder to notice.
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
    if (route.page !== undefined && !entry.hasPage) {
      missing.push(`${route.path} (page)`);
    }
    const carried = new Set(entry.methods);
    for (const method of Object.keys(route.methods)) {
      if (!carried.has(method as HttpMethod)) missing.push(`${method} ${route.path}`);
    }
  }

  const sockets = new Set(manifest.sockets.map((socket) => socket.path));
  for (const socket of table.sockets) {
    if (!sockets.has(socket.path)) missing.push(`${socket.path} (websocket)`);
  }

  return missing;
}
