/**
 * The URLs Fast's client router fetches a navigation from (PRD-68 round 3).
 *
 * A client navigation asks the server for one of two things about a page:
 *
 *   - "nav"  - the page's JSON partial (navigation = "server" routes)
 *   - "data" - the page's loader data
 *
 * Each has its own URL, the page's path under a reserved prefix:
 *
 *   /articles/a?tab=2  ->  /__fast/nav/articles/a?tab=2
 *                      ->  /__fast/data/articles/a?tab=2
 *
 * Why a distinct path, and not headers on the page URL or a query marker:
 *
 *   - The page URL then has one answer, its HTML, so a pre-rendered page can be
 *     a static file (a Bun static route, a CDN object) that never looks at a
 *     request header. With headers, every request to the page had to be read
 *     first, which cost a JS call per request.
 *   - A shared cache keys on the URL. Two URLs can never be confused, even by a
 *     cache that ignores `Vary`.
 *   - A query marker (`/x?_fast=nav`) does not work: routers and static hosts,
 *     Bun's included, match on the path alone and would answer it with the
 *     page's HTML, and the marker would show up in the page's own query.
 *
 * The server turns these URLs back into the page's own URL with the
 * `X-Fast-Nav` / `X-Fast-Loader` headers it has always read, so middleware,
 * loaders and handlers see the request they always saw. Those headers on the
 * page URL still work on the dynamic path for one release, as a fallback.
 */

export const NAV_PATH_PREFIX = "/__fast/nav";
export const DATA_PATH_PREFIX = "/__fast/data";

export type NavigationKind = "nav" | "data";

/** The URL a client navigation fetches `href`'s partial or loader data from. */
export function navigationUrl(href: string, kind: NavigationKind): string {
  const base = typeof location === "undefined" ? "http://localhost/" : location.href;
  const target = new URL(href, base);
  const prefix = Object.is(kind, "data") ? DATA_PATH_PREFIX : NAV_PATH_PREFIX;
  return `${prefix}${target.pathname}${target.search}`;
}

/** Whether `pathname` is one of the navigation URLs, which no app route can claim. */
export function isNavigationPath(pathname: string): boolean {
  return pathname.startsWith("/__fast/") && readNavigationPath(pathname) !== null;
}

/** The page path and kind a navigation pathname stands for, or null for any other pathname. */
export function readNavigationPath(
  pathname: string,
): { kind: NavigationKind; path: string } | null {
  for (const [prefix, kind] of [
    [NAV_PATH_PREFIX, "nav"],
    [DATA_PATH_PREFIX, "data"],
  ] as const) {
    if (!pathname.startsWith(prefix)) continue;
    const rest = pathname.slice(prefix.length);
    if (Object.is(rest, "")) return { kind, path: "/" };
    if (rest.startsWith("/")) return { kind, path: rest };
  }
  return null;
}

/**
 * The page request a navigation URL stands for: the page's own URL, with the
 * headers the server reads to answer a partial or loader data. Null for any
 * other URL.
 */
export function navigationRequest(request: Request, url: URL): Request | null {
  if (!url.pathname.startsWith("/__fast/")) return null;
  const target = readNavigationPath(url.pathname);
  if (target === null) return null;
  const headers = new Headers(request.headers);
  headers.set("x-fast-nav", "1");
  if (Object.is(target.kind, "data")) headers.set("x-fast-loader", "1");
  else headers.delete("x-fast-loader");
  // Concatenated onto the origin, so `/__fast/nav//other.host` stays on this host.
  return new Request(`${url.origin}${target.path}${url.search}`, {
    method: request.method,
    headers,
    signal: request.signal,
  });
}
