// PRD-160: a page with no `renderMode` export is static when that is provably
// safe, ssr otherwise. Provably safe means both:
//
//   1. the source of the page, its layouts, the middleware above it and the
//      local modules they import loads no data (source-loads.ts), and
//   2. a strict tracked render of the middleware chain, the layouts and the page
//      records no request read and no data load (PRD-105's tracker, extended).
//
// The source check runs first, so a page that loads data is never rendered to
// find out. A declared mode is returned as it is.

import { existsSync, readFileSync } from "node:fs";
import { relative } from "node:path";

import { _renderOutletSSR } from "../../core/src/dom/layout-outlet";
import { resolveChain } from "../../core/src/middleware/resolve";
import { findMiddlewareFiles } from "../../core/src/middleware/scan";
import type { Middleware, MiddlewareContext } from "../../core/src/middleware/types";
import { layoutChain } from "../../core/src/router/layout-chain";
import { lazyRequestContext } from "../../core/src/rpc/context";
import { _runPrebuild } from "../../core/src/ssr/prebuild";
import { renderToString } from "../../core/src/ssr/render";
import {
  _appLocation,
  type RequestRead,
  trackRequestReads,
} from "../../core/src/ssr/request-reads";
import {
  _rememberRenderMode,
  declaredRenderMode,
  type RenderModeResolution,
} from "./resolved-render-mode";
import { fillPath } from "./seo-files";
import { findSourceLoad, lineAt, type StripServerExports } from "./source-loads";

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
  return `${relative(root, file)}:${match === null || source === null ? 1 : lineAt(source, match.index)}`;
}

function exportPattern(name: string): RegExp {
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

/**
 * Resolves one page, or one params() path of it, to its render mode. Declared
 * modes come back unchanged; an undeclared page is static or ssr, with the
 * first blocking read or load and its `file:line` when ssr.
 */
export async function resolveRenderMode(
  input: ResolveRenderModeInput,
): Promise<RenderModeResolution> {
  const load = input.load ?? ((file: string): Promise<Module> => import(file) as Promise<Module>);
  const pageModule = await load(input.pageFile);
  const declared = declaredRenderMode(pageModule.renderMode);
  if (declared !== null) return declared;
  const resolution = await resolveUndeclared(input, pageModule, load);
  // A params() path is one of several: only the page as a whole is remembered.
  if (input.params === undefined) _rememberRenderMode(input.pageFile, resolution);
  return resolution;
}

async function resolveUndeclared(
  input: ResolveRenderModeInput,
  pageModule: Module,
  load: (file: string) => Promise<Module>,
): Promise<RenderModeResolution> {
  const { root, pageFile, pattern } = input;
  const read = input.read ?? readFromDisk;
  const pageSource = read(pageFile);
  const layoutFiles = input.layoutFiles ?? layoutChain(input.routesDir, pageFile);
  const layoutModules = await Promise.all(layoutFiles.map((file) => load(file)));

  // A guard decides per visitor whether the page is shown at all.
  for (const [file, module, source] of [
    [pageFile, pageModule, pageSource] as const,
    ...layoutFiles.map((file, i) => [file, layoutModules[i] ?? {}, read(file)] as const),
  ]) {
    if (typeof module.guard === "function") {
      return auto("has a guard", exportAt(root, file, source, exportPattern("guard")));
    }
  }

  const urlPath = input.params === undefined ? pattern : fillPath(pattern, input.params);
  if (urlPath === null) return auto("has params", `${relative(root, pageFile)}:1`);
  const middlewareFiles =
    input.middlewareFiles ?? middlewareFilesFor(input.routesDir, pageFile, pattern, urlPath);

  const dataLoad = await findDataLoad(
    input,
    pageModule,
    pageSource,
    layoutFiles,
    layoutModules,
    middlewareFiles,
    read,
  );
  if (hasParams(pattern) && input.params === undefined) {
    if (dataLoad === null) return auto("has params", `${relative(root, pageFile)}:1`);
    return auto(`has params, ${dataLoad.what}`, dataLoad.at);
  }
  if (dataLoad !== null) return auto(`loads data: ${dataLoad.what}`, dataLoad.at);

  return trackedRender(input, urlPath, pageModule, layoutModules, middlewareFiles, load);
}

async function findDataLoad(
  input: ResolveRenderModeInput,
  pageModule: Module,
  pageSource: string | null,
  layoutFiles: readonly string[],
  layoutModules: readonly Module[],
  middlewareFiles: readonly string[],
  read: (file: string) => string | null,
): Promise<{ what: string; at: string } | null> {
  const { root, pageFile } = input;
  const loaderPattern = exportPattern("loader");
  if (typeof pageModule.loader === "function") {
    return { what: "loader", at: exportAt(root, pageFile, pageSource, loaderPattern) };
  }
  for (const [i, file] of layoutFiles.entries()) {
    if (typeof layoutModules[i]?.loader === "function") {
      return { what: "loader", at: exportAt(root, file, read(file), loaderPattern) };
    }
  }
  const strip = input.strip ?? (await defaultStrip());
  const files = [
    { file: pageFile, source: pageSource ?? "", strip: true },
    ...layoutFiles.map((file) => ({ file, source: read(file) ?? "", strip: true })),
    ...middlewareFiles.map((file) => ({ file, source: read(file) ?? "" })),
  ];
  return findSourceLoad(files, root, read, strip);
}

async function trackedRender(
  input: ResolveRenderModeInput,
  urlPath: string,
  pageModule: Module,
  layoutModules: readonly Module[],
  middlewareFiles: readonly string[],
  load: (file: string) => Promise<Module>,
): Promise<RenderModeResolution> {
  const { root, pattern } = input;
  const page = pageModule.default;
  if (typeof page !== "function")
    return auto("has no default export", `${relative(root, input.pageFile)}:1`);
  const fillUrl = new URL(urlPath, "http://localhost");
  const request = new Request(fillUrl);
  const context = lazyRequestContext(request);
  context.routeUrl = { href: urlPath, pattern };
  const tracked = trackRequestReads(request, context, fillUrl.href, { strict: true, root });
  const scope = tracked.context as MiddlewareContext;

  // The chain runs as it would before the page: a read there is per visitor too.
  for (const file of middlewareFiles) {
    const middleware = (await load(file)).default;
    if (typeof middleware !== "function") continue;
    let reachedPage = false;
    const next = async (): Promise<Response> => {
      reachedPage = true;
      return new Response(null);
    };
    try {
      await tracked.run(() => (middleware as Middleware)(scope, next));
    } catch (failure) {
      return auto(`middleware failed: ${messageOf(failure)}`, `${relative(root, file)}:1`);
    }
    const read = blocking(tracked.records());
    if (read !== undefined) return auto(`middleware ${reasonFor(read)}`, read.at);
    // A middleware that answers without calling next() decides per request.
    if (!reachedPage) return auto("middleware answers the request", `${relative(root, file)}:1`);
  }

  const layouts = layoutModules.map((module) => module.default as Component);
  try {
    await tracked.run(() =>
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
    );
  } catch (failure) {
    // A flow, a CSRF token or a render error: what the page needs cannot be built once.
    const at = failure instanceof Error ? _appLocation(failure.stack, root) : undefined;
    return auto(`render failed: ${messageOf(failure)}`, at);
  }
  const read = blocking(tracked.records());
  if (read !== undefined) return auto(reasonFor(read), read.at);
  return { mode: "static", source: "auto" };
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/**
 * Resolves a page for every path it is served at: each path its `params()`
 * lists, resolved on its own, or the pattern alone.
 */
export async function resolveRenderModes(
  input: Omit<ResolveRenderModeInput, "params">,
): Promise<ResolvedPath[]> {
  const load = input.load ?? ((file: string): Promise<Module> => import(file) as Promise<Module>);
  const pageModule = await load(input.pageFile);
  const listParams = pageModule.params;
  if (!hasParams(input.pattern) || typeof listParams !== "function") {
    return [
      { path: input.pattern, params: {}, resolution: await resolveRenderMode({ ...input, load }) },
    ];
  }
  const declared = declaredRenderMode(pageModule.renderMode);
  let sets: Params[];
  try {
    sets = (await (listParams as () => Params[] | Promise<Params[]>)()) ?? [];
  } catch (failure) {
    const resolution = auto(
      `params() failed: ${messageOf(failure)}`,
      `${relative(input.root, input.pageFile)}:1`,
    );
    return [{ path: input.pattern, params: {}, resolution: declared ?? resolution }];
  }
  const out: ResolvedPath[] = [];
  for (const params of sets) {
    const path = fillPath(input.pattern, params) ?? input.pattern;
    out.push({ path, params, resolution: await resolveRenderMode({ ...input, load, params }) });
  }
  // The page as a whole is static only when every listed path is.
  if (declared === null) {
    const ssr = out.find((entry) => entry.resolution.mode !== "static");
    _rememberRenderMode(input.pageFile, ssr?.resolution ?? { mode: "static", source: "auto" });
  }
  return out;
}
