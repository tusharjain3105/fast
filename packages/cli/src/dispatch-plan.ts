import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { matchSegments, pathSegments, type RouteParams } from "../../core/src/router/match-path";
import type { HttpMethod } from "../../core/src/router/routes";
import type { RequestType } from "../../core/src/server/request-type";
import type { RouteEntry } from "./route-table";

/**
 * What the route table says about one pathname, before the method is known.
 * Dev builds one per request; `fast start` builds one per static path at
 * startup, so the request path does no matching at all.
 */
export interface PathPlan {
  /** The first table entry matching the pathname. */
  entry: RouteEntry | undefined;
  params: RouteParams;
  hasPage: boolean;
  /** The Allow header's methods for a method this path does not answer. */
  allow: string[];
}

export type ApiDecision =
  /** `exportName` is set when the handler answers for another method: HEAD runs GET. */
  | { kind: "handler"; file: string; exportName?: "GET" }
  | { kind: "options"; allow: string[] }
  | { kind: "not-allowed"; allow: string[] }
  | { kind: "none" };

const NO_PARAMS: RouteParams = Object.freeze({}) as RouteParams;

// Per table entry, its Allow list with and without a page at the path: the same on every
// request, so worked out once.
const allowLists = new WeakMap<RouteEntry, { plain: string[]; withPage: string[] }>();

function allowFor(entry: RouteEntry, hasPage: boolean): string[] {
  let lists = allowLists.get(entry);
  if (lists === undefined) {
    const methods = Object.keys(entry.methods);
    // A GET handler answers HEAD too (decideApi), so HEAD is listed wherever GET is.
    const list = (answersGet: boolean): string[] =>
      [...new Set([...methods, ...(answersGet ? ["GET", "HEAD"] : [])])].sort();
    lists = { plain: list(methods.includes("GET")), withPage: list(true) };
    allowLists.set(entry, lists);
  }
  return hasPage ? lists.withPage : lists.plain;
}

export function planPath(
  table: readonly RouteEntry[],
  pages: readonly { path: string }[],
  pathname: string,
): PathPlan {
  const segments = pathSegments(pathname);
  if (segments !== null) {
    for (const entry of table) {
      const params = matchSegments(entry.path, segments);
      if (params === null) continue;
      const hasPage = entry.hasPage || pages.some((r) => matchSegments(r.path, segments) !== null);
      return { entry, params, hasPage, allow: allowFor(entry, hasPage) };
    }
  }
  return { entry: undefined, params: NO_PARAMS, hasPage: false, allow: [] };
}

/**
 * Which part of the app answers `method` on a planned path. `requestType` is
 * read only when a GET could go to either the page or the handler (PRD-25).
 */
export function decideApi(
  plan: PathPlan,
  method: string,
  requestType: () => RequestType,
): ApiDecision {
  const entry = plan.entry;
  if (entry === undefined) return { kind: "none" };
  const handlerFile = entry.methods[method as HttpMethod];
  if (handlerFile !== undefined) {
    // Only GET is ambiguous: there is no HTML rendering path for the other
    // methods, so they always belong to the handler.
    if (!Object.is(method, "GET") || !plan.hasPage) return { kind: "handler", file: handlerFile };
    const type = requestType();
    if (Object.is(type, "html") || Object.is(type, "nav")) return { kind: "none" };
    return { kind: "handler", file: handlerFile };
  }
  // HEAD with no page reads as GET; Bun drops the body and keeps the headers.
  if (Object.is(method, "HEAD") && !plan.hasPage) {
    const getFile = entry.methods.GET;
    if (getFile !== undefined) return { kind: "handler", file: getFile, exportName: "GET" };
  }
  // GET falls through (a page or the 404 answers it), as does HEAD with a page.
  // OPTIONS is answered from the same list rather than refused.
  if (Object.is(method, "GET") || Object.is(plan.allow.length, 0)) return { kind: "none" };
  if (Object.is(method, "HEAD") && plan.hasPage) return { kind: "none" };
  return { kind: Object.is(method, "OPTIONS") ? "options" : "not-allowed", allow: plan.allow };
}

/**
 * Whether some pathname could match both route patterns. Exact on params and literals; a
 * catch-all is taken to meet anything at or past its position that has a segment there.
 */
export function patternsOverlap(left: string, right: string): boolean {
  const a = left.split("/").filter(Boolean);
  const b = right.split("/").filter(Boolean);
  for (let index = 0; ; index += 1) {
    const x = a[index];
    const y = b[index];
    // One ran out: they meet only if both did. A catch-all left on the other side still
    // needs a segment of its own, which this pathname would not have.
    if (x === undefined || y === undefined) return x === undefined && y === undefined;
    if (x.startsWith("*") || y.startsWith("*")) return true;
    if (x.startsWith(":") || y.startsWith(":")) continue;
    if (x !== y) return false;
  }
}

export function isStaticPattern(path: string): boolean {
  return !path.split("/").some((segment) => segment.startsWith(":") || segment.startsWith("*"));
}

// Characters a request path carries percent-encoded, or that Bun's router reads as syntax.
const UNROUTABLE_SEGMENT = /[:*?#%\s]/;

/**
 * The Bun.serve `routes` key for a table path, or null when Bun's router
 * cannot express it. Params are renamed by position: the handler matches with
 * Fast's own matcher, so Bun's names are never read, and two patterns that
 * differ only in param names map to one key.
 */
export function bunRoutePattern(path: string): string | null {
  const segments = path.split("/").filter(Boolean);
  const out: string[] = [];
  for (const [index, segment] of segments.entries()) {
    if (segment.startsWith("*")) {
      out.push("*");
      break;
    }
    if (segment.startsWith(":")) {
      out.push(`:p${index}`);
      continue;
    }
    if (UNROUTABLE_SEGMENT.test(segment)) return null;
    out.push(segment);
  }
  return `/${out.join("/")}`;
}

/** Absolute paths of every file under `dir`, following symlinks. Empty when `dir` is missing. */
export function listFiles(dir: string): Set<string> {
  const files = new Set<string>();
  let names: string[];
  try {
    names = readdirSync(dir, { recursive: true }) as string[];
  } catch {
    return files;
  }
  for (const name of names) {
    const full = join(dir, name);
    try {
      if (statSync(full).isFile()) files.add(full);
    } catch {
      // A dangling symlink is not a file Bun.file().exists() would find either.
    }
  }
  return files;
}

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

// A Headers instance, not a plain object: Bun copies it per Response instead of
// building one from the object each time. The copy also means a response whose
// headers a handler or middleware changes never changes the next one.
const JSON_INIT: ResponseInit = { headers: new Headers({ "Content-Type": "application/json" }) };

/** A handler's return value as the response it sends: a Response as is, anything else as JSON. */
export function apiResponse(result: unknown): Response {
  if (result instanceof Response) return result;
  return new Response(JSON.stringify(result), JSON_INIT);
}

// What the URL parser leaves exactly as it is (PRD-153): a path of these characters is not
// percent-encoded or rewritten, a host of plain labels or a dotted quad is not refused, and
// a port up to 65535 is kept. Anything else is left to the parser.
const PLAIN_PATH = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/]*$/;
// ".", "..", or either spelled with %2e: a segment the parser resolves away.
const DOT_SEGMENT = /\/(?:\.|%2e)(?:\.|%2e)?(?:\/|$)/i;
const NAMED_HOST = /^(?:[a-z0-9-]+\.)*[a-z][a-z0-9-]*$/i;
const DOTTED_QUAD =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

// A server sees the same Host on nearly every request: the last verdict is kept for it.
let lastAuthority: string | undefined;
let lastAuthorityPlain = false;

function isPlainAuthority(authority: string): boolean {
  if (Object.is(authority, lastAuthority)) return lastAuthorityPlain;
  lastAuthorityPlain = checkAuthority(authority);
  lastAuthority = authority;
  return lastAuthorityPlain;
}

function checkAuthority(authority: string): boolean {
  const colon = authority.lastIndexOf(":");
  const host = colon === -1 ? authority : authority.slice(0, colon);
  if (colon !== -1) {
    const port = authority.slice(colon + 1);
    if (!/^\d{1,5}$/.test(port) || Number(port) > 65_535) return false;
  }
  // A punycode label the parser would decode, and could refuse.
  if (/(?:^|\.)xn--/i.test(host)) return false;
  return NAMED_HOST.test(host) || DOTTED_QUAD.test(host);
}

/**
 * `new URL(url).pathname` for an http(s) URL whose pathname the parser would keep exactly as
 * written, read without parsing it; null for any other, which the caller parses.
 */
export function plainPathname(url: string): string | null {
  const scheme = url.startsWith("http://") ? 7 : url.startsWith("https://") ? 8 : -1;
  if (scheme === -1) return null;
  const start = url.indexOf("/", scheme);
  if (start === -1 || !isPlainAuthority(url.slice(scheme, start))) return null;
  const query = url.indexOf("?", start);
  const path = query === -1 ? url.slice(start) : url.slice(start, query);
  if (!PLAIN_PATH.test(path) || DOT_SEGMENT.test(path)) return null;
  return path;
}

/** How a `:param` pattern's params are read from Bun's match of its bunRoutePattern key. */
export interface BunMatch {
  /** Each param's name in the pattern and its key in Bun's `req.params`. */
  names: readonly (readonly [string, string])[];
  /** The pattern's segments; a param's is null. */
  segments: readonly (string | null)[];
}

/** Null for a pattern with a catch-all or no param, which Bun's params cannot stand for. */
export function bunMatchFor(pattern: string): BunMatch | null {
  if (bunRoutePattern(pattern) === null) return null;
  const names: [string, string][] = [];
  const segments: (string | null)[] = [];
  for (const [index, segment] of pattern.split("/").filter(Boolean).entries()) {
    if (segment.startsWith("*")) return null;
    if (segment.startsWith(":")) {
      names.push([segment.slice(1), `p${index}`]);
      segments.push(null);
      continue;
    }
    // Bun matches a static segment against the raw path, Fast against the parsed one: they
    // agree only on a segment the URL parser leaves as written.
    if (
      !PARSER_KEEPS_SEGMENT.test(segment) ||
      Object.is(segment, ".") ||
      Object.is(segment, "..")
    ) {
      return null;
    }
    segments.push(segment);
  }
  return names.length === 0 ? null : { names, segments };
}

// What the URL parser keeps unencoded in a path segment: unreserved and sub-delims, ":", "@".
const PARSER_KEEPS_SEGMENT = /^[A-Za-z0-9\-._~!$&'()*+,;=:@]+$/;

// RFC 3986 unreserved characters: a value of only these decodes from nothing the URL parser
// encodes, rewrites or cuts off, so Bun's decoding and Fast's agree on it.
const UNRESERVED_VALUE = /^[A-Za-z0-9\-._~]+$/;

/**
 * The params (and pathname) Fast's matcher reads for a request Bun routed to this match's
 * pattern, taken from Bun's own `req.params` without reading the URL (PRD-153). Null where
 * they could differ, which the caller answers by parsing the URL as before: a Host the URL
 * parser could refuse (Bun's `req.url` is then not absolute), and any value with a character
 * outside the unreserved set or a dot segment (Bun keeps `..`, the parser resolves it). Bun
 * matches static segments as written, so with every value unreserved the raw path is the
 * pathname the parser gives.
 */
export function paramsFromBun(
  match: BunMatch,
  bunParams: Record<string, string> | undefined,
  host: string | null,
): { params: RouteParams; pathname: string } | null {
  if (bunParams === undefined || host === null || !isPlainAuthority(host)) return null;
  const params: RouteParams = {};
  for (const [name, key] of match.names) {
    const value = bunParams[key];
    if (value === undefined || !UNRESERVED_VALUE.test(value)) return null;
    if (Object.is(value, ".") || Object.is(value, "..")) return null;
    params[name] = value;
  }
  let pathname = "";
  let param = 0;
  for (const segment of match.segments) {
    pathname += `/${segment ?? (params[match.names[param++]?.[0] ?? ""] as string)}`;
  }
  return { params, pathname };
}
