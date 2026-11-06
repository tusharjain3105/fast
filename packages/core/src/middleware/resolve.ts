// Turning a pathname into the chain that covers it (PRD-48).
//
// Pure, and deliberately unaware of routes. A chain is a property of the path,
// so a pathname that matches no route still resolves — which is what lets a
// middleware cover a 404 under a protected prefix.

import { matchPath } from "../router/match-path";
import { hasGroupSegment } from "../router/segments";
import type { MiddlewareEntry } from "./types";

// Marks a shipped prefix that covers one exact route pattern, which is how a
// group middleware reaches the client: a group adds no URL prefix to cover.
const EXACT = "=";

/** `/admin/users` -> `["admin", "users"]`; `""` and `/` -> `[]`. */
function segmentsOf(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0);
}

/**
 * True when `prefix` covers `pathname`.
 *
 * A `:param` segment matches exactly one segment and a `*` matches the whole
 * remainder, which is what convertSegment() already produced for `[id]` and
 * `[...slug]`. Reusing its output rather than re-deriving it keeps one matching
 * rule in the codebase instead of two that drift.
 */
function covers(prefix: string, pathname: string): boolean {
  return coversSegments(prefixSegments(prefix), segmentsOf(pathname));
}

// Middleware prefixes are a fixed, small set, so each is split once (PRD-153). The bound
// only guards against prefixes that are not a scan's.
const PREFIX_CACHE_LIMIT = 1000;
const prefixCache = new Map<string, string[]>();

function prefixSegments(prefix: string): string[] {
  let segments = prefixCache.get(prefix);
  if (segments === undefined) {
    segments = segmentsOf(prefix);
    if (prefixCache.size >= PREFIX_CACHE_LIMIT) prefixCache.clear();
    prefixCache.set(prefix, segments);
  }
  return segments;
}

function coversSegments(wanted: readonly string[], actual: readonly string[]): boolean {
  for (let index = 0; index < wanted.length; index += 1) {
    const segment = wanted[index];
    // A catch-all must still consume a segment, the same as :param, because
    // convertSegment() derives both from a directory segment — [...slug] and
    // [id] never match their own parent. Covering the parent path is expressed
    // by placing a middleware there instead.
    if (index >= actual.length) return false;
    if (segment?.startsWith("*") === true) return true;
    if (segment?.startsWith(":") === true) continue;
    if (!Object.is(segment, actual[index])) return false;
  }

  // Every prefix segment matched. A longer pathname is still covered: a
  // middleware at /admin owns everything beneath it.
  return true;
}

/** Depth of a prefix, used to order parents before children. */
function depthOf(entry: MiddlewareEntry): number {
  return prefixSegments(entry.prefix).length;
}

/** A group middleware (PRD-115) covers exactly the routes filed under it. */
function coversEntry(entry: MiddlewareEntry, pathname: string, actual: readonly string[]): boolean {
  if (!hasGroupSegment(entry.prefix)) return coversSegments(prefixSegments(entry.prefix), actual);
  return (entry.routes ?? []).some((route) => matchPath(route, pathname) !== null);
}

// URL middleware runs before group middleware: it covers by URL, so it sits outside any group.
function chainOrder(left: MiddlewareEntry, right: MiddlewareEntry): number {
  const grouped = Number(hasGroupSegment(left.prefix)) - Number(hasGroupSegment(right.prefix));
  if (grouped !== 0) return grouped;
  return depthOf(left) - depthOf(right);
}

/** `entries` in the order they run, outermost first. Shared with the rpc chain. */
export function orderChain(entries: readonly MiddlewareEntry[]): MiddlewareEntry[] {
  return [...entries].sort(chainOrder);
}

/**
 * Every entry covering `pathname`, outermost first.
 *
 * Sorted here rather than trusting the scan order, because the runner's
 * correctness depends on the root wrapping its children and a caller assembling
 * entries by hand should not be able to get that wrong.
 */
export function resolveChain(
  entries: readonly MiddlewareEntry[],
  pathname: string,
): MiddlewareEntry[] {
  const actual = segmentsOf(pathname);
  return orderChain(entries.filter((entry) => coversEntry(entry, pathname, actual)));
}

/**
 * Every prefix that has a middleware, shortest first.
 *
 * This is what the client is told, so it knows which navigations must reach the
 * server. It carries prefixes and never the middleware themselves.
 */
export function coveredPrefixes(entries: readonly MiddlewareEntry[]): string[] {
  const seen = new Set(entries.filter((e) => !hasGroupSegment(e.prefix)).map((e) => e.prefix));
  // Shortest first, then by name: the list is embedded in every page's state, so
  // its order must not depend on the order the scan found the files in.
  const prefixes = [...seen]
    .sort()
    .sort((left, right) => segmentsOf(left).length - segmentsOf(right).length);
  const exact = new Set(
    entries.flatMap((entry) =>
      hasGroupSegment(entry.prefix) ? (entry.routes ?? []).map((route) => `${EXACT}${route}`) : [],
    ),
  );
  return [...prefixes, ...[...exact].sort()];
}

/**
 * True when `pathname` sits under any covered prefix.
 *
 * The client uses this to decide whether a navigation must reach the server.
 * It shares `covers()` with `resolveChain` deliberately: a client rule that
 * disagreed with the server's would send the wrong navigations, and the
 * symptom would be a protected page rendering before its redirect.
 */
export function isCoveredPath(prefixes: readonly string[], pathname: string): boolean {
  return prefixes.some((prefix) =>
    prefix.startsWith(EXACT)
      ? matchPath(prefix.slice(EXACT.length), pathname) !== null
      : covers(prefix, pathname),
  );
}
