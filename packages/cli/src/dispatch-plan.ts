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
