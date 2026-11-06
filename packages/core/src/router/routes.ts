import type { PageResult } from "../dom/page-result";
import type { GuardFn } from "./guards";
import { matchPath } from "./match-path";
import type { SeoModule } from "./seo";
import type { TitleModule } from "./title";

export type RenderMode = "static" | "isr" | "ppr" | "ssr";

/**
 * Utility to extract parameter names from a path string.
 * Example: ExtractParams<"/users/:id"> -> { id: string }
 * Example: ExtractParams<"/docs/*"> -> { slug: string[] }
 */
export type ExtractParams<T extends string> = string extends T
  ? Record<string, string | string[]>
  : T extends `${string}:${infer Param}/${infer Rest}`
    ? { [K in Param]: string } & ExtractParams<Rest>
    : T extends `${string}:${infer Param}`
      ? { [K in Param]: string }
      : T extends `${string}*${infer Name}`
        ? { [K in Name extends "" ? "slug" : Name]: string[] }
        : Record<string, never>;

/**
 * A page or layout component. It may return what a JSX child may be: a Node, a
 * string, a number, nothing, or an array of these (PRD-134).
 */
// oxlint-disable-next-line typescript/no-explicit-any -- props are route specific
export type RouteComponent<P = any> = (props: P) => PageResult;

export interface RouteConfig<P extends string = string> {
  path: P;
  page: RouteComponent<ExtractParams<P>>;
  layout?: RouteComponent;
  // Nested layout chain: layouts[0] is the outermost, layouts[N] the innermost.
  // Outlet at depth N renders layouts[N], falling through to page when exhausted.
  layouts?: Array<RouteComponent>;
  guard?: GuardFn<ExtractParams<P>>;
  render?: RenderMode;
  revalidate?: number;
  // Opt into server-driven navigation (PRD-33.4): on SPA nav the client fetches
  // a server-rendered partial for this route instead of re-running it in the
  // browser. Enables pages with server-only data without a full reload.
  serverNav?: boolean;
  // The page exports a loader (PRD-74): client navigation fetches its data before rendering.
  loader?: boolean;
  // PRD-150 `urls: true`: the steps of its flow, each served at `<path>/<step>`.
  flowSteps?: readonly string[];
  // The page's `title` export (PRD-125), resolved on client navigation.
  title?: unknown;
  // The page's `description` and `image` exports (PRD-127), registered only with a seo block.
  description?: unknown;
  image?: unknown;
  // The layouts' `title` and `titleTemplate` exports, outermost first, like `layouts`, and
  // with a seo block their `description` and `image`.
  layoutTitles?: readonly (TitleModule & SeoModule)[];
  // params() enumerates all param sets for static SSG build of dynamic routes.
  params?: () => Array<Record<string, string>> | Promise<Array<Record<string, string>>>;
}

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS";

/**
 * Context passed to a file-based route handler. Mirrors the subset of the
 * Elysia handler context that route handlers depend on; kept loose so handlers
 * can destructure `params`, `query`, `body`, and reach the raw `request`.
 */
export interface RouteHandlerContext {
  request: Request;
  url: URL;
  // A catch-all param is an array of its decoded segments.
  params: Record<string, string | string[]>;
  query: Record<string, string>;
  // oxlint-disable-next-line typescript/no-explicit-any -- request body is handler-defined
  body?: any;
  [key: string]: unknown;
}

/**
 * A single file-based route handler: one exported HTTP method from a file.
 * A file exporting GET + POST yields two RouteHandler entries.
 */
export interface RouteHandler {
  path: string;
  method: HttpMethod;
  handler: (context: RouteHandlerContext) => unknown;
  filePath: string;
}

export interface CompiledRoute {
  path: string;
  page: RouteComponent;
  layout?: RouteComponent;
  // oxlint-disable-next-line typescript/no-explicit-any -- internal registry
  guard?: GuardFn<any>;
  render?: RenderMode;
  revalidate?: number;
  serverNav?: boolean;
  loader?: boolean;
  flowSteps?: readonly string[];
  params?: () => Array<Record<string, string>> | Promise<Array<Record<string, string>>>;
  _regex: RegExp;
  _paramNames: string[];
}

/**
 * The global repository of registered config routes.
 * Stored in registration order; first match wins.
 */
export const _routes: CompiledRoute[] = [];

/**
 * Compiles a path string into a RegExp for matching.
 * Converts `:id` to a capture group `([^/]+)`
 * Converts `*` to a catch-all capture group `(.*)`
 */
function compileRoutePath(path: string): { regex: RegExp; paramNames: string[] } {
  const paramNames: string[] = [];

  // Normalise a registered "/drafts/" to "/drafts" so the optional trailing
  // slash added below does not become a required double slash.
  const normalised = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;

  let regexStr = normalised.replace(/:([a-zA-Z0-9_]+)/g, (_, paramName) => {
    paramNames.push(paramName);
    return "([^/]+)";
  });

  // Handle wildcards/catch-alls
  regexStr = regexStr.replace(/\*([A-Za-z0-9_]*)/g, (_, name: string) => {
    paramNames.push(name || "slug");
    return "(.+)";
  });

  // Exact matching, tolerating one optional trailing slash. "/drafts" and
  // "/drafts/" are the same resource: browsers, link checkers and pasted URLs
  // all produce the second form, and it used to 404. The root is left alone so
  // that "//" stays unmatched.
  //
  // This also settles the empty-segment case: ":slug" compiles to ([^/]+),
  // which requires at least one character, so "/articles/" matches the
  // collection route and never the dynamic one with an empty param.
  regexStr = regexStr === "/" ? "^/$" : `^${regexStr}/?$`;

  return {
    regex: new RegExp(regexStr),
    paramNames,
  };
}

/**
 * Registers an array of configuration-based routes.
 * The order of registration dictates the matching priority (first exact match wins).
 */
// oxlint-disable-next-line typescript/no-explicit-any -- generic config
export function registerRoutes<const T extends readonly RouteConfig<any>[]>(routes: T): void {
  for (const route of routes) {
    const { regex, paramNames } = compileRoutePath(route.path);
    _routes.push({
      ...route,
      _regex: regex,
      _paramNames: paramNames,
    });
  }
}

export interface RouteMatchResult<P extends string = string> {
  route: RouteConfig<P>;
  params: ExtractParams<P>;
  /**
   * Matched through a flow step (PRD-150 `urls: true`): `<page>/<step>` renders the page,
   * and the flow on it decides whether `step` is its current one.
   */
  step?: { readonly base: string; readonly name: string };
}

/**
 * Iterate through the compiled routes and return the first one that matches the pathname.
 * Extracts path parameters (and catch-all slugs) into a params object.
 */
export function matchRoute(pathname: string): RouteMatchResult | null {
  for (const route of _routes) {
    const params = matchPath(route.path, pathname);
    if (params === null) continue;
    // oxlint-disable-next-line typescript/no-explicit-any -- cast to generic result
    return { route: route as any, params: params as any };
  }
  return matchFlowStep(pathname);
}

// A page whose flow has `urls: true` stands for `<page>/<step>`, for that flow's states
// only (read from its files at scan time); its use() redirects to the current step.
function matchFlowStep(pathname: string): RouteMatchResult | null {
  const trimmed = pathname.replace(/\/+$/, "");
  const cut = trimmed.lastIndexOf("/");
  if (cut < 0) return null;
  const segment = trimmed.slice(cut + 1);
  if (Object.is(segment, "")) return null;
  let name: string;
  try {
    name = decodeURIComponent(segment);
  } catch {
    return null;
  }
  const base = trimmed.slice(0, cut) || "/";
  for (const route of _routes) {
    if (!route.flowSteps?.includes(name)) continue;
    const params = matchPath(route.path, base);
    if (params === null) continue;
    // oxlint-disable-next-line typescript/no-explicit-any -- cast to generic result
    return { route: route as any, params: params as any, step: { base, name } };
  }
  return null;
}
