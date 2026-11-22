// PRD-160: a page with no `renderMode` export is static when that is provably
// safe, ssr otherwise (the rules: render-mode-engine.ts).
//
// Resolving imports the app's modules and renders its pages, so it runs in a
// short-lived Bun subprocess (render-mode-child.ts): the caller's process never
// evaluates an app module, never gets a duplicate store or database handle, and
// never has fetch patched. The parent holds a hard per-page time limit: a page
// that hangs, even in a synchronous loop, is ssr "render timed out", the child is
// killed and the rest resolve in a new one.

import { join } from "node:path";

import type { IconCompileOptions } from "../../compiler/src/icons";
import type { PreferenceSpec } from "../../core/src/preferences/spec";
import type { _RoutesData } from "../../core/src/router/routes-object";
import type { PrerenderSettings } from "./render-mode-child";
import type { PageRequest, PageResult, Params } from "./render-mode-engine";
import {
  _rememberPathModes,
  _rememberRenderMode,
  type RenderModeResolution,
} from "./resolved-render-mode";

export {
  cachedRenderMode,
  declaredRenderMode,
  forgetRenderMode,
  type RenderModeResolution,
} from "./resolved-render-mode";
export type { PrerenderSettings } from "./render-mode-child";
export type { PageRequest, PageResult } from "./render-mode-engine";

/** Prefixes every protocol line the child writes, so an app's own logging is ignored. */
export const LINE_PREFIX = "@@fast-resolve ";

const CHILD = join(import.meta.dir, "render-mode-child.ts");
const DEFAULT_TIMEOUT_MS = 10_000;

export interface ResolveBatchOptions {
  /** The app's root: every `at` is relative to it, and the child runs there. */
  root: string;
  routesDir: string;
  /** The hard limit per page, import and every render included. 10 s by default. */
  timeoutMs?: number;
  /** The compiler options the app's server uses for .tsx. */
  compile?: { ssr?: boolean; icons?: IconCompileOptions };
  /** `fast build`'s pre-render settings: each static path comes back with its markup. */
  prerender?: PrerenderSettings;
  /** The app's preferences (fast.config.ts), declared in the child as the server declares them. */
  preferences?: PreferenceSpec[];
  /** Report each page's files (PageResult.deps): the dev server re-resolves when one changes. */
  reportDeps?: boolean;
  /** The `routes` map the server installs (PRD-161), so a page reading it renders as served. */
  routes?: _RoutesData | false;
  /**
   * Keep each auto result for cachedRenderMode(). True by default; the dev server keeps
   * them itself, so a result an edit made stale while it resolved is dropped.
   */
  remember?: boolean;
}

export interface ResolveRenderModeInput extends Omit<
  ResolveBatchOptions,
  "compile" | "prerender" | "preferences" | "reportDeps" | "remember" | "routes"
> {
  /** The route pattern, e.g. `/posts/:slug`. */
  pattern: string;
  pageFile: string;
  /** Outermost first. Defaults to the layouts around the page file. */
  layoutFiles?: string[];
  /** Outermost first. Defaults to the `_middleware.ts` files covering the pattern. */
  middlewareFiles?: string[];
  /** One path from the page's `params()`: resolve the page as that path. */
  params?: Params;
}

export interface ResolvedPath {
  /** The URL path: the pattern, or the pattern filled with one params() entry. */
  path: string;
  params: Params;
  resolution: RenderModeResolution;
}

/** A child's result as the resolution callers keep: mode, source, reason, at, frozen. */
export function resolutionOf(result: PageResult): RenderModeResolution {
  const resolution: RenderModeResolution = { mode: result.mode, source: result.source };
  if (result.reason !== undefined) resolution.reason = result.reason;
  if (result.at !== undefined) resolution.at = result.at;
  if (result.frozen !== undefined) resolution.frozen = result.frozen;
  return resolution;
}

type ChildOutcome =
  | { kind: "done"; results: PageResult[][] }
  | { kind: "stopped"; results: PageResult[][]; at: number; why: string };

/** Runs one child over `pages` until it finishes, crashes or a page outlives the limit. */
async function runChild(
  options: ResolveBatchOptions,
  pages: PageRequest[],
  timeoutMs: number,
): Promise<ChildOutcome> {
  const child = Bun.spawn([process.execPath, CHILD], {
    cwd: options.root,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, FAST_RENDER_MODE_CHILD: "1" },
  });
  child.stdin.write(
    JSON.stringify({
      root: options.root,
      routesDir: options.routesDir,
      timeoutMs,
      pages,
      compile: options.compile,
      prerender: options.prerender,
      preferences: options.preferences,
      routes: options.routes,
      reportDeps: options.reportDeps,
    }),
  );
  await child.stdin.end();

  const results: PageResult[][] = [];
  let current = -1;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startClock = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      child.kill(9);
    }, timeoutMs);
  };

  const decoder = new TextDecoder();
  let buffered = "";
  let finished = false;
  for await (const chunk of child.stdout) {
    buffered += decoder.decode(chunk, { stream: true });
    let newline = buffered.indexOf("\n");
    while (newline !== -1) {
      const line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      newline = buffered.indexOf("\n");
      if (!line.startsWith(LINE_PREFIX)) continue;
      const message = JSON.parse(line.slice(LINE_PREFIX.length)) as {
        start?: number;
        page?: number;
        results?: PageResult[];
        pages?: PageResult[];
      };
      if (message.start !== undefined) {
        current = message.start;
        startClock();
      } else if (message.page !== undefined && message.results !== undefined) {
        results[message.page] = message.results;
        clearTimeout(timer);
      } else if (message.pages !== undefined) {
        finished = true;
      }
    }
  }
  clearTimeout(timer);
  await child.exited;
  if (finished && results.length === pages.length) return { kind: "done", results };
  // Stopped inside page `current`, or before the first page began.
  const at = Math.max(current, results.length);
  if (timedOut) return { kind: "stopped", results, at, why: "render timed out" };
  const stderr = (await new Response(child.stderr).text()).trim().split("\n").at(-1) ?? "";
  return { kind: "stopped", results, at, why: `resolver failed: ${scrub(stderr, options.root)}` };
}

function scrub(text: string, root: string): string {
  return text
    .replaceAll(`${root}/`, "")
    .replace(/(^|[\s"'`(])(?:[A-Za-z]:[\\/]|\/)(?:[^\s"'`()\\/]+[\\/])+([^\s"'`()\\/]+)/g, "$1$2");
}

/**
 * Resolves `pages` in one subprocess, page by page, in order. Each result lists
 * the page's paths with their mode. A page that outlives the limit or crashes
 * the child is ssr, and the pages after it resolve in a new child.
 */
export async function resolveRenderModeBatch(
  options: ResolveBatchOptions,
  pages: PageRequest[],
): Promise<PageResult[][]> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const out: PageResult[][] = [];
  let remaining = pages;
  while (remaining.length > 0) {
    const outcome = await runChild(options, remaining, timeoutMs);
    if (outcome.kind === "done") {
      out.push(...outcome.results);
      break;
    }
    out.push(...outcome.results.slice(0, outcome.at));
    const failed = remaining[outcome.at];
    if (failed !== undefined) {
      out.push([
        {
          file: failed.file,
          path: failed.pattern,
          params: failed.params ?? {},
          mode: "ssr",
          source: "auto",
          reason: outcome.why,
        },
      ]);
    }
    remaining = remaining.slice(outcome.at + 1);
  }
  if (options.remember === false) return out;
  for (const [i, page] of pages.entries()) {
    const results = out[i] ?? [];
    if (page.params !== undefined || results.length === 0) continue;
    // The page as a whole is static only when every path is; declared modes are not cached.
    const first = results[0];
    if (first === undefined || first.source !== "auto") continue;
    const ssr = results.find((result) => result.mode !== "static");
    _rememberRenderMode(page.file, resolutionOf(ssr ?? first));
    if (results.some((result) => result.path !== page.pattern)) {
      _rememberPathModes(
        page.file,
        new Map(results.map((result) => [result.path, resolutionOf(result)])),
      );
    }
  }
  return out;
}

/**
 * Resolves one page, or one params() path of it. A route with params and no
 * `params` given is ssr ("has params"): resolveRenderModes() lists its paths.
 */
export async function resolveRenderMode(
  input: ResolveRenderModeInput,
): Promise<RenderModeResolution> {
  const [results] = await resolveRenderModeBatch(input, [pageRequest(input, false)]);
  const first = results?.[0];
  if (first === undefined) return { mode: "ssr", source: "auto", reason: "not resolved" };
  return resolutionOf(first);
}

/** Resolves a page for every path it is served at: each path its `params()` lists, or the pattern. */
export async function resolveRenderModes(
  input: Omit<ResolveRenderModeInput, "params">,
): Promise<ResolvedPath[]> {
  const [results] = await resolveRenderModeBatch(input, [pageRequest(input, true)]);
  return (results ?? []).map((result) => ({
    path: result.path,
    params: result.params,
    resolution: resolutionOf(result),
  }));
}

function pageRequest(input: ResolveRenderModeInput, expandParams: boolean): PageRequest {
  const request: PageRequest = { file: input.pageFile, pattern: input.pattern, expandParams };
  if (input.layoutFiles !== undefined) request.layoutFiles = input.layoutFiles;
  if (input.middlewareFiles !== undefined) request.middlewareFiles = input.middlewareFiles;
  if (input.params !== undefined) request.params = input.params;
  return request;
}
