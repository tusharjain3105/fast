import type { FastRegister } from "../index";
import type { ParamsOf } from "./route-types";

type RouteQueryValue = string | number | boolean;

/** The optional second argument of a param route in `routes`: appended as `?query#hash`. */
export interface RouteLinkOptions {
  query?: Record<string, RouteQueryValue | RouteQueryValue[] | null | undefined>;
  hash?: string;
}

type HrefSegment<S extends string> = S extends `[${string}]` ? string : S;

/** The URLs a route pattern builds: `/blogs/[slug]` gives `/blogs/${string}`. */
export type RouteHref<P extends string> = P extends `${infer Head}/${infer Tail}`
  ? `${HrefSegment<Head>}/${RouteHref<Tail>}`
  : HrefSegment<P>;

/** A param route in `routes`, generated into `.fast/routes.d.ts` per route pattern. */
export type _RouteFn<P extends string> = (
  params: ParamsOf<P>,
  options?: RouteLinkOptions,
) => RouteHref<P> | `${RouteHref<P>}${"?" | "#"}${string}`;

interface LooseRouteNode {
  (params?: Record<string, string | string[]>, options?: RouteLinkOptions): string;
  readonly [key: string]: LooseRoute;
}

/** Before generation any key reads as a URL string, a folder of routes and a param route at once. */
type LooseRoute = string & LooseRouteNode;

/**
 * The app's routes as values (PRD-161): `routes.about` is `"/about"`, `routes.blogs.slug({ slug })`
 * builds `/blogs/<slug>`. `fast dev`, `fast build` and `fast types` register the app's shape in
 * `.fast/routes.d.ts`; before the first of them runs, every key is typed loosely as
 * `LooseRoute`, so code compiles but nothing is checked.
 */
export type Routes = FastRegister extends { routes: infer R }
  ? R
  : { readonly [key: string]: LooseRoute };

/**
 * The map Fast generates from the route scan (PRD-161): per key, a static route's URL, a param
 * route's id (`/blogs/[slug]`), or a folder of routes. `false` when fast.config.ts sets
 * `routes: { typedObject: false }`.
 */
export interface _RoutesData {
  readonly [key: string]: string | _RoutesData;
}

type RouteSegment =
  { kind: "text"; text: string } | { kind: "param"; name: string } | { kind: "rest"; name: string };

function parsePattern(pattern: string): RouteSegment[] {
  return pattern
    .split("/")
    .slice(1)
    .map((segment): RouteSegment => {
      if (segment.startsWith("[...") && segment.endsWith("]")) {
        return { kind: "rest", name: segment.slice(4, -1) };
      }
      if (segment.startsWith("[") && segment.endsWith("]")) {
        return { kind: "param", name: segment.slice(1, -1) };
      }
      return { kind: "text", text: segment };
    });
}

function missingParam(pattern: string, name: string, wanted: string): Error {
  return new Error(`routes: ${pattern} needs params.${name}, ${wanted}.`);
}

function fillSegment(
  segment: RouteSegment,
  params: Record<string, unknown>,
  pattern: string,
): string {
  if (segment.kind === "text") return segment.text;
  const value = params[segment.name];
  if (segment.kind === "param") {
    if (typeof value !== "string" || value === "") {
      throw missingParam(pattern, segment.name, "a non-empty string");
    }
    return encodeURIComponent(value);
  }
  // A catch-all matches one segment or more, so an empty array builds a URL no route serves.
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((part) => typeof part !== "string")
  ) {
    throw missingParam(pattern, segment.name, "an array of one string or more");
  }
  return value.map((part: string) => encodeURIComponent(part)).join("/");
}

function queryString(query: RouteLinkOptions["query"]): string {
  if (query === undefined) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === null || item === undefined) continue;
      search.append(key, String(item));
    }
  }
  const text = search.toString();
  return text === "" ? "" : `?${text}`;
}

function hashString(hash: string | undefined): string {
  if (hash === undefined || hash === "" || hash === "#") return "";
  return hash.startsWith("#") ? hash : `#${hash}`;
}

function routeFunction(pattern: string): (params?: object, options?: RouteLinkOptions) => string {
  const segments = parsePattern(pattern);
  return (params = {}, options = {}) => {
    const filled = segments.map((segment) =>
      fillSegment(segment, params as Record<string, unknown>, pattern),
    );
    return `/${filled.join("/")}${queryString(options.query)}${hashString(options.hash)}`;
  };
}

// Null-prototype objects with own keys only: routes named constructor or toString are URLs,
// and no inherited member reads as a route.
function routeNode(data: _RoutesData): Record<string, unknown> {
  const node: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(data)) {
    const value = data[key];
    if (value === undefined) continue;
    if (typeof value !== "string") node[key] = Object.freeze(routeNode(value));
    // A param route is decided by its id holding `[`, as the generated type decides it.
    else node[key] = value.includes("[") ? routeFunction(value) : value;
  }
  return node;
}

let installRoutes: ((data: _RoutesData | false | null) => void) | undefined;

/**
 * Sets the map `routes` reads: Fast calls it in dev, build and start before app code runs, and
 * again in dev when a route file is added, renamed or removed. `null` unloads it.
 */
export function _installRoutes(data: _RoutesData | false | null): void {
  installRoutes?.(data);
}

function createRoutes(initial: _RoutesData | false | null): Routes {
  const table: Record<string, unknown> = Object.create(null);
  let current: _RoutesData | false | null = null;
  installRoutes = (data) => {
    for (const key of Object.keys(table)) Reflect.deleteProperty(table, key);
    current = data;
    if (data !== null && data !== false) Object.assign(table, routeNode(data));
  };
  installRoutes(initial);
  return new Proxy(table, {
    get(target, key): unknown {
      // Symbol reads come from inspection (toStringTag, toPrimitive), and `then` from a
      // promise resolving with the object: neither is app code reading a route.
      if (typeof key === "symbol") return Reflect.get(target, key);
      if (current === false) {
        if (key === "then") return undefined;
        throw new Error(
          `routes.${key}: the routes object is off (routes: { typedObject: false } in ` +
            `fast.config.ts). Remove the switch, or write the URL string.`,
        );
      }
      if (current === null) {
        if (key === "then") return undefined;
        throw new Error(
          `routes.${key}: the routes map is not loaded. fast dev, fast build and fast start ` +
            `load it before app code runs; outside them (a plain bun test) write the URL string.`,
        );
      }
      return Reflect.get(target, key);
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
  }) as Routes;
}

// The client build and the dev server write the app's map here, so the browser has it before
// any module reads a route. Read only by the call below: an app that never imports `routes`
// lets the bundler drop both, the map with them.
const BUNDLED_ROUTES: _RoutesData | false | null = null; // fast:routes-data

export const routes: Routes = /* @__PURE__ */ createRoutes(BUNDLED_ROUTES);
