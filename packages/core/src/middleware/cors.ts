// Cross-origin requests, as a middleware a _middleware.ts exports (PRD-107).

import { RPC_PATH } from "../rpc/endpoint";
import type { Middleware, MiddlewareContext, Next } from "./types";

/** Who may call: `"*"`, one origin, a list, a pattern, or a decision per origin. */
export type CorsOrigin =
  | string
  | RegExp
  | readonly (string | RegExp)[]
  | ((origin: string) => boolean);

export interface CorsOptions {
  /** Required. `"*"` answers anyone, and cannot be combined with `credentials`. */
  origin: CorsOrigin;
  /** Sends `Access-Control-Allow-Credentials: true`. */
  credentials?: boolean;
  /** A preflight's `Access-Control-Allow-Methods`. Defaults to GET, HEAD, PUT, PATCH, POST, DELETE. */
  methods?: readonly string[];
  /** A preflight's `Access-Control-Allow-Headers`. Unset, the requested headers are allowed. */
  headers?: readonly string[];
  /** `Access-Control-Expose-Headers` on every allowed response. */
  exposeHeaders?: readonly string[];
  /** A preflight's `Access-Control-Max-Age`, in seconds. Defaults to 600. */
  maxAge?: number;
}

type HeaderPairs = [string, string][];

const DEFAULT_METHODS = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"];
const DEFAULT_MAX_AGE = 600;
const ALLOW_ORIGIN = "access-control-allow-origin";

// With g or y, test() keeps a lastIndex between calls, so one origin would pass and
// then fail on the next request.
function stateless(pattern: RegExp): RegExp {
  const flags = pattern.flags.replace(/[gy]/g, "");
  return Object.is(flags, pattern.flags) ? pattern : new RegExp(pattern.source, flags);
}

function originMatcher(origin: CorsOrigin): (requestOrigin: string) => boolean {
  if (typeof origin === "function") return origin;
  if (origin instanceof RegExp) {
    const pattern = stateless(origin);
    return (requestOrigin) => pattern.test(requestOrigin);
  }
  if (typeof origin === "string") return (requestOrigin) => Object.is(requestOrigin, origin);
  const exact = new Set(origin.filter((item): item is string => typeof item === "string"));
  const patterns = origin.filter((item): item is RegExp => item instanceof RegExp).map(stateless);
  return (requestOrigin) =>
    exact.has(requestOrigin) || patterns.some((pattern) => pattern.test(requestOrigin));
}

function validateString(origin: string): void {
  if (Object.is(origin, "*") || Object.is(origin, "null")) return;
  let normalized: string | null = null;
  try {
    normalized = new URL(origin).origin;
  } catch {
    normalized = null;
  }
  if (normalized !== null && Object.is(normalized, origin)) return;
  // A browser sends the origin lowercased, with no path or trailing slash, so anything
  // else would never match and the API would look broken rather than closed.
  const hint = normalized === null || Object.is(normalized, "null") ? "" : ` Use "${normalized}".`;
  throw new Error(
    `cors() was given the origin "${origin}", which is not written as a browser sends one: ` +
      `scheme, host and port only, lowercase, with no path or trailing slash.${hint}`,
  );
}

function validatePattern(pattern: RegExp): void {
  // Unanchored, /app\.example\.com/ also matches https://app.example.com.evil.test.
  if (pattern.source.endsWith("$")) return;
  throw new Error(
    `cors() was given the RegExp ${String(pattern)}, which does not end with $, so an ` +
      `origin that merely contains a match passes. Anchor it: /${pattern.source}$/${pattern.flags}.`,
  );
}

function validate(options: CorsOptions): void {
  const origin = options.origin as CorsOrigin | undefined;
  if (origin === undefined || origin === null || Object.is(origin, "")) {
    throw new Error(
      'cors() needs an origin: "*", an origin such as "https://app.example.com", a list, ' +
        "a RegExp or a function. There is no default, so an API is never opened by accident.",
    );
  }
  if (Array.isArray(origin) && origin.includes("*")) {
    throw new Error(
      'cors() was given "*" inside a list, where it matches nothing. Use origin: "*".',
    );
  }
  const items: readonly unknown[] = Array.isArray(origin) ? origin : [origin];
  for (const item of items) {
    if (typeof item === "string") validateString(item);
    if (item instanceof RegExp) validatePattern(item);
  }
  if (options.credentials === true && Object.is(origin, "*")) {
    throw new Error(
      'cors() refuses credentials: true with origin "*": browsers reject a wildcard origin ' +
        "on a credentialed request. Name the origins that may send cookies instead.",
    );
  }
  const maxAge = options.maxAge;
  if (maxAge !== undefined && (!Number.isInteger(maxAge) || maxAge < 0)) {
    throw new Error(`cors() maxAge must be a whole number of seconds, 0 or more; got ${maxAge}.`);
  }
}

/** Adds `names` to a comma-separated header, skipping any already listed in any case. */
function mergeList(headers: Headers, header: string, names: readonly string[]): void {
  const current = headers.get(header);
  if (current === null) {
    headers.set(header, names.join(","));
    return;
  }
  const listed = new Set(current.split(",").map((token) => token.trim().toLowerCase()));
  if (listed.has("*")) return;
  const missing = names.filter((name) => !listed.has(name.toLowerCase()));
  if (missing.length > 0) headers.set(header, [current, ...missing].join(", "));
}

function addVary(headers: Headers, name: string): void {
  mergeList(headers, "vary", [name]);
}

/**
 * The `cors()` middleware: CORS headers on the responses beneath its folder, and the
 * preflight answered before the route runs. Throws at startup on options a browser
 * would refuse.
 */
export function cors(options: CorsOptions): Middleware {
  validate(options);
  const anyOrigin = Object.is(options.origin, "*");
  const matches = anyOrigin ? (): boolean => true : originMatcher(options.origin);

  // Everything but the echoed origin is fixed, so it is joined once here.
  const responsePairs: HeaderPairs = [];
  if (options.credentials === true) {
    responsePairs.push(["access-control-allow-credentials", "true"]);
  }
  const exposeHeaders = options.exposeHeaders ?? [];

  const fixedAllowHeaders = options.headers?.join(",");
  const preflightPairs: HeaderPairs = [
    ...responsePairs,
    ["access-control-allow-methods", (options.methods ?? DEFAULT_METHODS).join(",")],
    ["access-control-max-age", String(options.maxAge ?? DEFAULT_MAX_AGE)],
  ];
  if (fixedAllowHeaders !== undefined) {
    preflightPairs.push(["access-control-allow-headers", fixedAllowHeaders]);
  }
  const prebuiltPreflight: HeaderPairs | null =
    anyOrigin && fixedAllowHeaders !== undefined ? [[ALLOW_ORIGIN, "*"], ...preflightPairs] : null;

  /** The Access-Control-Allow-Origin value for this request, or null for none. */
  function allowedOrigin(request: Request): string | null {
    if (anyOrigin) return "*";
    const requestOrigin = request.headers.get("origin");
    if (requestOrigin === null || !matches(requestOrigin)) return null;
    return requestOrigin;
  }

  function preflight(request: Request, allowed: string | null): Response {
    if (prebuiltPreflight !== null)
      return new Response(null, { status: 204, headers: prebuiltPreflight });
    const headers = new Headers();
    if (!anyOrigin) headers.set("vary", "Origin");
    if (allowed === null) return new Response(null, { status: 204, headers });
    headers.set(ALLOW_ORIGIN, allowed);
    for (const [name, value] of preflightPairs) headers.set(name, value);
    if (fixedAllowHeaders === undefined) {
      const requested = request.headers.get("access-control-request-headers");
      if (requested !== null) headers.set("access-control-allow-headers", requested);
      addVary(headers, "Access-Control-Request-Headers");
    }
    return new Response(null, { status: 204, headers });
  }

  function apply(headers: Headers, allowed: string | null): void {
    if (!anyOrigin) addVary(headers, "Origin");
    if (allowed === null) return;
    // A route that set its own CORS headers knows better than the folder's defaults.
    if (!headers.has(ALLOW_ORIGIN)) headers.set(ALLOW_ORIGIN, allowed);
    for (const [name, value] of responsePairs) if (!headers.has(name)) headers.set(name, value);
    if (exposeHeaders.length > 0)
      mergeList(headers, "access-control-expose-headers", exposeHeaders);
  }

  function decorate(response: Response, allowed: string | null): Response {
    try {
      apply(response.headers, allowed);
      return response;
    } catch {
      // A response with immutable headers, such as one passed through from fetch():
      // the same status and body under headers that can be added to.
      const copy = new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: new Headers(response.headers),
      });
      apply(copy.headers, allowed);
      return copy;
    }
  }

  return function corsMiddleware(ctx: MiddlewareContext, next: Next): Response | Promise<Response> {
    // Cookie-authenticated and CSRF-guarded: opening it to other origins is not cors()'s call.
    if (Object.is(ctx.url.pathname, RPC_PATH)) return next();
    const request = ctx.request;
    const allowed = allowedOrigin(request);
    if (
      Object.is(request.method, "OPTIONS") &&
      request.headers.has("access-control-request-method")
    ) {
      return preflight(request, allowed);
    }
    return next().then((response) => decorate(response, allowed));
  };
}
