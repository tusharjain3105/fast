import type { FastComponent } from "../dom/h";
import type { GuardFn } from "./guards";
import { matchPath } from "./match-path";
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

export interface RouteConfig<P extends string = string> {
  path: P;
  page: FastComponent<ExtractParams<P>>;
  // oxlint-disable-next-line typescript/no-explicit-any -- generic component
  layout?: FastComponent<any>;
  // Nested layout chain: layouts[0] is the outermost, layouts[N] the innermost.
  // Outlet at depth N renders layouts[N], falling through to page when exhausted.
  // oxlint-disable-next-line typescript/no-explicit-any -- generic component
  layouts?: Array<FastComponent<any>>;
  guard?: GuardFn<ExtractParams<P>>;
  render?: RenderMode;
  revalidate?: number;
  // Opt into server-driven navigation (PRD-33.4): on SPA nav the client fetches
  // a server-rendered partial for this route instead of re-running it in the
  // browser. Enables pages with server-only data without a full reload.
  serverNav?: boolean;
  // The page exports a loader (PRD-74): client navigation fetches its data before rendering.
  loader?: boolean;
  // The page's `title` export (PRD-125), resolved on client navigation.
  title?: unknown;
  // The layouts' `title` and `titleTemplate` exports, outermost first, like `layouts`.
  layoutTitles?: readonly TitleModule[];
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
  // oxlint-disable-next-line typescript/no-explicit-any -- internal registry
  page: FastComponent<any>;
  // oxlint-disable-next-line typescript/no-explicit-any -- internal registry
  layout?: FastComponent<any>;
  // oxlint-disable-next-line typescript/no-explicit-any -- internal registry
  guard?: GuardFn<any>;
  render?: RenderMode;
  revalidate?: number;
  serverNav?: boolean;
  loader?: boolean;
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
  return null;
}
