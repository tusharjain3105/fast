// PRD-160: the resolver's work, run only inside the resolver's own subprocess
// (render-mode-child.ts). It imports app modules, patches fetch and installs the
// read probe, none of which may happen in a build or dev server process; the
// parent (resolve-render-mode.ts) never imports this file.
//
// A page is static when all of these hold:
//   1. the source of the page, its layouts, the middleware above it and every
//      app module they import loads no data and imports no I/O client;
//   2. every middleware above it is pure: cors(), compose() of pure ones, or a
//      module exporting `pure = true`. Middleware is never run;
//   3. importing those modules, and a strict tracked render of the layouts and
//      the page, record no request read and no data load.

import { existsSync, readFileSync } from "node:fs";

import { _renderOutletSSR } from "../../core/src/dom/layout-outlet";
import { isPureMiddleware } from "../../core/src/middleware/pure";
import { resolveChain } from "../../core/src/middleware/resolve";
import { findMiddlewareFiles } from "../../core/src/middleware/scan";
import type { Middleware } from "../../core/src/middleware/types";
import { layoutChain } from "../../core/src/router/layout-chain";
import { _setSSRUrl } from "../../core/src/router/url";
import { lazyRequestContext } from "../../core/src/rpc/context";
import { _INLINE_SLOT } from "../../core/src/ssr/inline-sources";
import { _runPrebuild } from "../../core/src/ssr/prebuild";
import { renderToString } from "../../core/src/ssr/render";
import {
  _appLocation,
  isTrackedRunTimeout,
  type RequestRead,
  trackRequestReads,
} from "../../core/src/ssr/request-reads";
import { watchFrozenValues } from "./frozen-values";
import { declaredRenderMode, type RenderModeResolution } from "./resolved-render-mode";
import { fillPath } from "./seo-files";
import {
  appPath,
  findSourceLoad,
  lineAt,
  localImports,
  type StripServerExports,
} from "./source-loads";

type Module = Record<string, unknown>;
export type Params = Record<string, string | string[]>;
// oxlint-disable-next-line typescript/no-explicit-any -- page and layout components take any props
type Component = (props: any) => Node;

/** One page to resolve, as the parent sends it. */
export interface PageRequest {
  file: string;
  /** The route pattern, e.g. `/posts/:slug`. */
  pattern: string;
  /** Outermost first. Defaults to layoutChain(routesDir, file). */
  layoutFiles?: string[];
  /** Outermost first. Defaults to the `_middleware.ts` files covering the pattern. */
  middlewareFiles?: string[];
  /** Resolve this one path only. */
  params?: Params;
  /** Call the page's params() and resolve each listed path; otherwise a params route is ssr. */
  expandParams?: boolean;
}

/** One resolved path of a page, as the child reports it. */
export interface PageResult extends RenderModeResolution {
  file: string;
  path: string;
  params: Params;
  /**
   * The page's markup from the render that resolved it static, when the parent asked
   * for it: `fast build` pre-renders the path from it instead of rendering again.
   */
  content?: string;
  /**
   * Every file the page's mode depends on, absolute: the page, its layouts, the
   * middleware above it and their local imports. Reported when the parent asks (dev).
   */
  deps?: string[];
}

export interface EngineOptions {
  root: string;
  routesDir: string;
  /** A wait (an import, a render) longer than this is ssr; the parent's hard limit backs it. */
  timeoutMs: number;
  strip: StripServerExports;
  /** Report the markup of each path resolved static (PageResult.content). */
  keepContent?: boolean;
  /** The caller's inline mark, put in place of this process's own in reported markup. */
  inlineSlot?: string;
  /** Report each page's files (PageResult.deps), so the dev server knows what to watch. */
  reportDeps?: boolean;
}

function readFromDisk(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function hasParams(pattern: string): boolean {
  return pattern.split("/").some((segment) => segment.startsWith(":") || segment.startsWith("*"));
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

export function auto(reason: string, at: string | undefined): RenderModeResolution {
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

/**
 * An absolute path in a reason would leak the build machine's layout into the
 * build report: app paths become app-relative, any other keeps its file name.
 */
export function scrubPaths(text: string, root: string): string {
  let out = text;
  for (const prefix of new Set([root, root.replaceAll("\\", "/")])) {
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

function fileOfAt(at: string): string {
  return at.replace(/:\d+$/, "");
}

/**
 * Resolves pages one after another in one process. A module several pages share
 * is evaluated once, during the first page's import: what its top-level code read
 * is kept by file and counted again for every later page that imports it.
 */
export function createEngine(options: EngineOptions): {
  resolvePage(page: PageRequest): Promise<PageResult[]>;
} {
  const { root } = options;
  const moduleReads = new Map<string, RequestRead[]>();

  function trackerFor(urlPath: string, pattern: string): ReturnType<typeof trackRequestReads> {
    const fillUrl = new URL(urlPath, "http://localhost");
    const request = new Request(fillUrl);
    const context = lazyRequestContext(request);
    context.routeUrl = { href: fillUrl.pathname, pattern };
    return trackRequestReads(request, context, fillUrl.href, { strict: true, root });
  }

  async function resolvePage(page: PageRequest): Promise<PageResult[]> {
    const graph = new Set<string>();
    const results = await resolveInGraph(page, graph);
    if (options.reportDeps !== true) return results;
    const deps = [...graph];
    return results.map((result) => ({ ...result, deps }));
  }

  async function resolveInGraph(page: PageRequest, graph: Set<string>): Promise<PageResult[]> {
    const { file: pageFile, pattern } = page;
    const one = (resolution: RenderModeResolution, path = pattern, params: Params = {}) => [
      { file: pageFile, path, params, ...resolution },
    ];
    const layoutFiles = page.layoutFiles ?? layoutChain(options.routesDir, pageFile);
    const middlewareFiles =
      page.middlewareFiles ?? middlewareFilesFor(options.routesDir, pageFile, pattern, pattern);
    const entryFiles = [pageFile, ...layoutFiles, ...middlewareFiles];
    const sources = new Map(entryFiles.map((file) => [file, readFromDisk(file)]));
    for (const file of entryFiles) graph.add(file);
    for (const file of entryFiles) {
      for (const dependency of localImports(file, sources.get(file) ?? "", readFromDisk)) {
        graph.add(dependency.file);
      }
    }

    // Imported in the tracked scope, so what their top-level code reads is recorded.
    const importTracker = trackerFor(pattern, pattern);
    let modules: Module[];
    try {
      modules = await importTracker.run(
        () => Promise.all(entryFiles.map((file) => import(file) as Promise<Module>)),
        { timeoutMs: options.timeoutMs, moduleLoads: true },
      );
    } catch (failure) {
      if (isTrackedRunTimeout(failure)) return one(auto("render timed out", undefined));
      const at = failure instanceof Error ? _appLocation(failure.stack, root) : undefined;
      return one(auto(`import failed: ${messageOf(failure, root)}`, at));
    }
    for (const read of importTracker.records()) {
      if (read.at === undefined) continue;
      const list = moduleReads.get(fileOfAt(read.at)) ?? [];
      list.push(read);
      moduleReads.set(fileOfAt(read.at), list);
    }
    const graphFiles = new Set([...graph].map((file) => appPath(root, file)));
    const importReads = [
      ...importTracker.records(),
      ...[...moduleReads.entries()]
        .filter(([file]) => graphFiles.has(file))
        .flatMap(([, reads]) => reads),
    ];

    const pageModule = modules[0] ?? {};
    const layoutModules = modules.slice(1, 1 + layoutFiles.length);
    const middlewareModules = modules.slice(1 + layoutFiles.length);

    // The paths: one params() entry each, or the pattern.
    let paths: { path: string; params: Params | undefined }[] = [
      { path: pattern, params: page.params },
    ];
    if (page.params !== undefined) {
      paths = [{ path: fillPath(pattern, page.params) ?? pattern, params: page.params }];
    } else if (
      page.expandParams === true &&
      hasParams(pattern) &&
      typeof pageModule.params === "function"
    ) {
      try {
        const sets =
          (await (pageModule.params as () => Params[] | Promise<Params[]>)()) ?? ([] as Params[]);
        paths = sets.map((params) => ({ path: fillPath(pattern, params) ?? pattern, params }));
      } catch (failure) {
        const declared = declaredRenderMode(pageModule.renderMode);
        const at = `${appPath(root, pageFile)}:1`;
        return one(declared ?? auto(`params() failed: ${messageOf(failure, root)}`, at));
      }
    }

    const declared = declaredRenderMode(pageModule.renderMode);
    if (declared !== null) {
      return paths.map(({ path, params }) => ({
        file: pageFile,
        path,
        params: params ?? {},
        ...declared,
      }));
    }

    const shared = await sharedChecks({
      page,
      layoutFiles,
      middlewareFiles,
      pageModule,
      layoutModules,
      middlewareModules,
      sources,
      importReads,
    });
    const out: PageResult[] = [];
    for (const { path, params } of paths) {
      if (shared !== null) {
        out.push({ file: pageFile, path, params: params ?? {}, ...shared });
        continue;
      }
      _setSSRUrl(path, pattern);
      const rendered = await trackedRender(
        trackerFor(path, pattern),
        pageFile,
        pageModule,
        layoutModules,
        params ?? {},
      );
      const result: PageResult = {
        file: pageFile,
        path,
        params: params ?? {},
        ...rendered.resolution,
      };
      if (options.keepContent === true && rendered.content !== undefined) {
        const slot = options.inlineSlot;
        result.content =
          slot === undefined ? rendered.content : rendered.content.replaceAll(_INLINE_SLOT, slot);
      }
      out.push(result);
    }
    return out;
  }

  // Everything that holds the page to ssr whatever path it renders.
  async function sharedChecks(input: {
    page: PageRequest;
    layoutFiles: readonly string[];
    middlewareFiles: readonly string[];
    pageModule: Module;
    layoutModules: readonly Module[];
    middlewareModules: readonly Module[];
    sources: ReadonlyMap<string, string | null>;
    importReads: readonly RequestRead[];
  }): Promise<RenderModeResolution | null> {
    const { page, layoutFiles, middlewareFiles, pageModule, layoutModules, sources } = input;
    const pageFile = page.file;
    const sourceOf = (file: string): string | null => sources.get(file) ?? null;

    // A guard decides per visitor whether the page is shown at all.
    const guarded: [string, Module][] = [
      [pageFile, pageModule],
      ...layoutFiles.map((file, i): [string, Module] => [file, layoutModules[i] ?? {}]),
    ];
    for (const [file, module] of guarded) {
      if (typeof module.guard === "function") {
        return auto("has a guard", exportAt(root, file, sourceOf(file), exportPattern("guard")));
      }
    }

    const dataLoad = findDataLoad(pageFile, pageModule, layoutFiles, layoutModules, sources);
    // Route params with no listed path: one render could not stand for every value.
    const listed = page.expandParams === true && typeof pageModule.params === "function";
    if (hasParams(page.pattern) && page.params === undefined && !listed) {
      if (dataLoad === null) return auto("has params", `${appPath(root, pageFile)}:1`);
      return auto(`has params, ${dataLoad.what}`, dataLoad.at);
    }
    if (dataLoad !== null) return auto(`loads data: ${dataLoad.what}`, dataLoad.at);

    for (const [i, file] of middlewareFiles.entries()) {
      // A middleware module's own exports, not a route module's.
      const middlewareModule = input.middlewareModules[i] ?? {};
      const pure = Object.is(middlewareModule.pure, true);
      if (pure || isPureMiddleware(middlewareModule.default)) continue;
      const at = exportAt(root, file, sourceOf(file), exportPattern("default"));
      return auto("middleware runs per request", at);
    }

    const loaded = blocking(input.importReads);
    if (loaded !== undefined) return auto(reasonFor(loaded), loaded.at);
    return null;
  }

  function findDataLoad(
    pageFile: string,
    pageModule: Module,
    layoutFiles: readonly string[],
    layoutModules: readonly Module[],
    sources: ReadonlyMap<string, string | null>,
  ): { what: string; at: string } | null {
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
    const files = [...sources.keys()].map((file) => ({
      file,
      source: sourceOf(file) ?? "",
      // Route handlers are stripped from pages and layouts: their reads are not the page's.
      strip: file === pageFile || layoutFiles.includes(file),
    }));
    return findSourceLoad(files, root, readFromDisk, options.strip);
  }

  async function trackedRender(
    tracked: ReturnType<typeof trackRequestReads>,
    pageFile: string,
    pageModule: Module,
    layoutModules: readonly Module[],
    params: Params,
  ): Promise<{ resolution: RenderModeResolution; content?: string }> {
    const page = pageModule.default;
    if (typeof page !== "function") {
      return { resolution: auto("has no default export", `${appPath(root, pageFile)}:1`) };
    }
    const layouts = layoutModules.map((module) => module.default as Component);
    let content: string;
    const frozen = watchFrozenValues(root);
    try {
      // As fast build pre-renders a static page, state included: this markup is its pre-render.
      content = await tracked.run(
        () =>
          _runPrebuild(() =>
            renderToString(
              () => _renderOutletSSR({ layouts, page: page as Component, params, data: undefined }),
              { state: {} },
            ),
          ),
        { timeoutMs: options.timeoutMs },
      );
    } catch (failure) {
      if (isTrackedRunTimeout(failure)) return { resolution: auto("render timed out", undefined) };
      // A flow, a CSRF token or a render error: what the page needs cannot be built once.
      const at = failure instanceof Error ? _appLocation(failure.stack, root) : undefined;
      return { resolution: auto(`render failed: ${messageOf(failure, root)}`, at) };
    } finally {
      frozen.stop();
    }
    const read = blocking(tracked.records());
    if (read !== undefined) return { resolution: auto(reasonFor(read), read.at) };
    const resolution: RenderModeResolution = { mode: "static", source: "auto" };
    const frozenReads = frozen.reads();
    if (frozenReads.length > 0) resolution.frozen = frozenReads;
    return { resolution, content };
  }

  return { resolvePage };
}
