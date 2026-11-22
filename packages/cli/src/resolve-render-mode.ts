// PRD-160: a page with no `renderMode` export is static when that is provably
// safe, ssr otherwise. Provably safe means all of:
//
//   1. the source of the page, its layouts, the middleware above it and every
//      app module they import loads no data and imports no I/O client
//      (source-loads.ts);
//   2. every middleware above it is pure: Fast's cors() or compose() of pure
//      ones, or a module exporting `pure = true`. Middleware is never run here;
//   3. importing those modules, and a strict tracked render of the layouts and
//      the page, record no request read and no data load.
//
// The source check runs before the render, so a page that loads data is never
// rendered to find out. A declared mode is returned as it is.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { sep } from "node:path";

import { _renderOutletSSR } from "../../core/src/dom/layout-outlet";
import { isPureMiddleware } from "../../core/src/middleware/pure";
import { resolveChain } from "../../core/src/middleware/resolve";
import { findMiddlewareFiles } from "../../core/src/middleware/scan";
import type { Middleware } from "../../core/src/middleware/types";
import { layoutChain } from "../../core/src/router/layout-chain";
import { lazyRequestContext } from "../../core/src/rpc/context";
import { _runPrebuild } from "../../core/src/ssr/prebuild";
import { renderToString } from "../../core/src/ssr/render";
import {
  _appLocation,
  isTrackedRunTimeout,
  type RequestRead,
  trackRequestReads,
} from "../../core/src/ssr/request-reads";
import {
  _rememberRenderMode,
  declaredRenderMode,
  type RenderModeResolution,
} from "./resolved-render-mode";
import { fillPath } from "./seo-files";
import {
  appPath,
  findSourceLoad,
  lineAt,
  localImports,
  type StripServerExports,
} from "./source-loads";

export {
  cachedRenderMode,
  declaredRenderMode,
  forgetRenderMode,
  type RenderModeResolution,
} from "./resolved-render-mode";

type Module = Record<string, unknown>;
type Params = Record<string, string | string[]>;
// oxlint-disable-next-line typescript/no-explicit-any -- page and layout components take any props
type Component = (props: any) => Node;

const DEFAULT_TIMEOUT_MS = 10_000;

export interface ResolveRenderModeInput {
  /** The app's root: every `at` is relative to it. */
  root: string;
  routesDir: string;
  /** The route pattern, e.g. `/posts/:slug`. */
  pattern: string;
  pageFile: string;
  /** Outermost first. Defaults to layoutChain(routesDir, pageFile). */
  layoutFiles?: readonly string[];
  /** Outermost first. Defaults to the `_middleware.ts` files covering the page's path. */
  middlewareFiles?: readonly string[];
  /** One path from the page's `params()`: resolve the page as that path. */
  params?: Params;
  /** Imports a page, layout or middleware module. Defaults to import(). */
  load?: (file: string) => Promise<Module>;
  /** Reads a source file, or null. Defaults to the disk. */
  read?: (file: string) => string | null;
  /** Strips route handlers from a page (PRD-38). Defaults to the compiler's. */
  strip?: StripServerExports;
  /** How long importing, then rendering, may take before the page is ssr. 10 s by default. */
  timeoutMs?: number;
}

export interface ResolvedPath {
  /** The URL path: the pattern, or the pattern filled with one params() entry. */
  path: string;
  params: Params;
  resolution: RenderModeResolution;
}

function readFromDisk(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function importModule(file: string): Promise<Module> {
  return import(file) as Promise<Module>;
}

function hasParams(pattern: string): boolean {
  return pattern.split("/").some((segment) => segment.startsWith(":") || segment.startsWith("*"));
}

async function defaultStrip(): Promise<StripServerExports> {
  const { stripServerExports } = await import("../../compiler/src/index");
  return stripServerExports;
}

/** The middleware files covering `urlPath`, outermost first, as the server would run them. */
export function middlewareFilesFor(
  routesDir: string,
  pageFile: string,
  pattern: string,
  urlPath: string,
): string[] {
  if (!existsSync(routesDir)) return [];
  const locations = findMiddlewareFiles(routesDir, () => [
    { filePath: pageFile, routePath: pattern },
  ]);
  const entries = locations.map((location) => ({
    ...location,
    middleware: (() => undefined) as Middleware,
  }));
  return resolveChain(entries, urlPath).map((entry) => entry.filePath);
}

/** `file:line` of the first line in `source` matching `pattern`, else of line 1. */
function exportAt(root: string, file: string, source: string | null, pattern: RegExp): string {
  const match = source === null ? null : pattern.exec(source);
  const line = match === null || source === null ? 1 : lineAt(source, match.index);
  return `${appPath(root, file)}:${line}`;
}

function exportPattern(name: string): RegExp {
  if (name === "default") return /export\s+default\b/;
  return new RegExp(
    `export\\s+(?:async\\s+)?(?:function\\*?|const|let|var)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`,
  );
}

function auto(reason: string, at: string | undefined): RenderModeResolution {
  return at === undefined
    ? { mode: "ssr", source: "auto", reason }
    : { mode: "ssr", source: "auto", reason, at };
}

function reasonFor(read: RequestRead): string {
  return read.kind === "load" ? `loads data: ${read.what}` : `reads ${read.what}`;
}

// Route params are fixed for a pattern without any and for a params() path, and a
// pattern with them and no params() is ssr before anything renders.
const PARAM_READS = new Set(["url.params", "params"]);

function blocking(records: readonly RequestRead[]): RequestRead | undefined {
  return records.find((read) => !PARAM_READS.has(read.what));
}

// An absolute path in a reason would leak the build machine's layout into the
// build report: app paths become app-relative, any other keeps its file name.
function scrubPaths(text: string, root: string): string {
  let out = text;
  for (const prefix of new Set([root, root.split(sep).join("/")])) {
    const withSep = prefix.endsWith("/") || prefix.endsWith("\\") ? prefix : `${prefix}/`;
    out = out.replaceAll(withSep, "").replaceAll(withSep.replaceAll("/", "\\"), "");
  }
  return out.replace(
    /(^|[\s"'`(])(?:file:\/\/)?(?:[A-Za-z]:[\\/]|\/)(?:[^\s"'`()\\/]+[\\/])+([^\s"'`()\\/]+)/g,
    "$1$2",
  );
}

function messageOf(failure: unknown, root: string): string {
  return scrubPaths(failure instanceof Error ? failure.message : String(failure), root);
}

// Bun keeps one evaluation per module. Dropping the app's modules from the cache
// makes the tracked import evaluate them again, so their top-level loads are
// recorded even when the page was imported before.
function forgetModules(files: Iterable<string>): void {
  for (const file of files) {
    let real = file;
    try {
      real = realpathSync(file);
    } catch {
      continue;
    }
    delete require.cache[real];
  }
}

/**
 * Resolves one page, or one params() path of it, to its render mode. Declared
 * modes come back unchanged; an undeclared page is static or ssr, with the
 * first blocking read or load and its `file:line` when ssr.
 */
export async function resolveRenderMode(
  input: ResolveRenderModeInput,
): Promise<RenderModeResolution> {
  const resolution = await resolveOne(input);
  // A params() path is one of several: only the page as a whole is remembered.
  if (input.params === undefined && resolution.source === "auto") {
    _rememberRenderMode(input.pageFile, resolution);
  }
  return resolution;
}

async function resolveOne(input: ResolveRenderModeInput): Promise<RenderModeResolution> {
  const { root, pageFile, pattern } = input;
  const load = input.load ?? importModule;
  const read = input.read ?? readFromDisk;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const urlPath = input.params === undefined ? pattern : fillPath(pattern, input.params);
  const layoutFiles = input.layoutFiles ?? layoutChain(input.routesDir, pageFile);
  const middlewareFiles =
    input.middlewareFiles ??
    middlewareFilesFor(input.routesDir, pageFile, pattern, urlPath ?? pattern);
  const entryFiles = [pageFile, ...layoutFiles, ...middlewareFiles];
  const sources = new Map(entryFiles.map((file) => [file, read(file)]));
  const graph = new Set(entryFiles);
  for (const file of entryFiles) {
    for (const dependency of localImports(file, sources.get(file) ?? "", read)) {
      graph.add(dependency.file);
    }
  }

  const fillUrl = new URL(urlPath ?? "/", "http://localhost");
  const request = new Request(fillUrl);
  const context = lazyRequestContext(request);
  context.routeUrl = { href: fillUrl.pathname, pattern };
  const tracked = trackRequestReads(request, context, fillUrl.href, { strict: true, root });

  // Imported in the tracked scope, so a load their top-level code makes is recorded.
  if (input.load === undefined) forgetModules(graph);
  let modules: Module[];
  try {
    modules = await tracked.run(() => Promise.all(entryFiles.map((file) => load(file))), {
      timeoutMs,
      moduleLoads: true,
    });
  } catch (failure) {
    if (isTrackedRunTimeout(failure)) return auto("render timed out", undefined);
    const at = failure instanceof Error ? _appLocation(failure.stack, root) : undefined;
    return auto(`import failed: ${messageOf(failure, root)}`, at);
  }
  const pageModule = modules[0] ?? {};
  const layoutModules = modules.slice(1, 1 + layoutFiles.length);
  const middlewareModules = modules.slice(1 + layoutFiles.length);

  const declared = declaredRenderMode(pageModule.renderMode);
  if (declared !== null) return declared;

  // A guard decides per visitor whether the page is shown at all.
  const guarded = [
    [pageFile, pageModule],
    ...layoutFiles.map((file, i) => [file, layoutModules[i] ?? {}] as const),
  ] as const;
  for (const [file, module] of guarded) {
    if (typeof module.guard === "function") {
      return auto(
        "has a guard",
        exportAt(root, file, sources.get(file) ?? null, exportPattern("guard")),
      );
    }
  }

  if (urlPath === null) return auto("has params", `${appPath(root, pageFile)}:1`);
  const dataLoad = await findDataLoad(input, pageModule, layoutFiles, layoutModules, sources);
  if (hasParams(pattern) && input.params === undefined) {
    if (dataLoad === null) return auto("has params", `${appPath(root, pageFile)}:1`);
    return auto(`has params, ${dataLoad.what}`, dataLoad.at);
  }
  if (dataLoad !== null) return auto(`loads data: ${dataLoad.what}`, dataLoad.at);

  for (const [i, file] of middlewareFiles.entries()) {
    // A middleware module's own exports, not a route module's.
    const middlewareModule = middlewareModules[i] ?? {};
    const pure = Object.is(middlewareModule.pure, true);
    if (pure || isPureMiddleware(middlewareModule.default)) continue;
    const at = exportAt(root, file, sources.get(file) ?? null, exportPattern("default"));
    return auto("middleware runs per request", at);
  }

  const loaded = blocking(tracked.records());
  if (loaded !== undefined) return auto(reasonFor(loaded), loaded.at);

  return trackedRender(input, tracked, pageModule, layoutModules, timeoutMs);
}

async function findDataLoad(
  input: ResolveRenderModeInput,
  pageModule: Module,
  layoutFiles: readonly string[],
  layoutModules: readonly Module[],
  sources: ReadonlyMap<string, string | null>,
): Promise<{ what: string; at: string } | null> {
  const { root, pageFile } = input;
  const read = input.read ?? readFromDisk;
  const loaderPattern = exportPattern("loader");
  const sourceOf = (file: string): string | null => sources.get(file) ?? null;
  if (typeof pageModule.loader === "function") {
    return { what: "loader", at: exportAt(root, pageFile, sourceOf(pageFile), loaderPattern) };
  }
  for (const [i, file] of layoutFiles.entries()) {
    if (typeof layoutModules[i]?.loader === "function") {
      return { what: "loader", at: exportAt(root, file, sourceOf(file), loaderPattern) };
    }
  }
  const strip = input.strip ?? (await defaultStrip());
  const files = [...sources.keys()].map((file) => ({
    file,
    source: sourceOf(file) ?? "",
    // Route handlers are stripped from pages and layouts: their reads are not the page's.
    strip: file === pageFile || layoutFiles.includes(file),
  }));
  return findSourceLoad(files, root, read, strip);
}

async function trackedRender(
  input: ResolveRenderModeInput,
  tracked: ReturnType<typeof trackRequestReads>,
  pageModule: Module,
  layoutModules: readonly Module[],
  timeoutMs: number,
): Promise<RenderModeResolution> {
  const { root } = input;
  const page = pageModule.default;
  if (typeof page !== "function") {
    return auto("has no default export", `${appPath(root, input.pageFile)}:1`);
  }
  const layouts = layoutModules.map((module) => module.default as Component);
  try {
    await tracked.run(
      () =>
        _runPrebuild(() =>
          renderToString(() =>
            _renderOutletSSR({
              layouts,
              page: page as Component,
              params: input.params ?? {},
              data: undefined,
            }),
          ),
        ),
      { timeoutMs },
    );
  } catch (failure) {
    if (isTrackedRunTimeout(failure)) return auto("render timed out", undefined);
    // A flow, a CSRF token or a render error: what the page needs cannot be built once.
    const at = failure instanceof Error ? _appLocation(failure.stack, root) : undefined;
    return auto(`render failed: ${messageOf(failure, root)}`, at);
  }
  const read = blocking(tracked.records());
  if (read !== undefined) return auto(reasonFor(read), read.at);
  return { mode: "static", source: "auto" };
}

/**
 * Resolves a page for every path it is served at: each path its `params()`
 * lists, resolved on its own, or the pattern alone.
 */
export async function resolveRenderModes(
  input: Omit<ResolveRenderModeInput, "params">,
): Promise<ResolvedPath[]> {
  const load = input.load ?? importModule;
  // Only to read params(): resolveRenderMode imports the page again, tracked.
  const pageModule = await load(input.pageFile);
  const listParams = pageModule.params;
  if (!hasParams(input.pattern) || typeof listParams !== "function") {
    return [{ path: input.pattern, params: {}, resolution: await resolveRenderMode(input) }];
  }
  const declared = declaredRenderMode(pageModule.renderMode);
  let sets: Params[];
  try {
    sets = (await (listParams as () => Params[] | Promise<Params[]>)()) ?? [];
  } catch (failure) {
    const resolution = auto(
      `params() failed: ${messageOf(failure, input.root)}`,
      `${appPath(input.root, input.pageFile)}:1`,
    );
    return [{ path: input.pattern, params: {}, resolution: declared ?? resolution }];
  }
  const out: ResolvedPath[] = [];
  for (const params of sets) {
    const path = fillPath(input.pattern, params) ?? input.pattern;
    out.push({ path, params, resolution: await resolveRenderMode({ ...input, params }) });
  }
  // The page as a whole is static only when every listed path is.
  if (declared === null) {
    const ssr = out.find((entry) => entry.resolution.mode !== "static");
    _rememberRenderMode(input.pageFile, ssr?.resolution ?? { mode: "static", source: "auto" });
  }
  return out;
}
