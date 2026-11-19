// ---------------------------------------------------------------------------
// ssr/isr.ts: Incremental Static Regeneration (ISR) for Fast.
//
// handleISRRequest() implements stale-while-revalidate:
//   - Cache miss:  render → store → return fresh HTML.
//   - Cache hit:   return cached HTML immediately (within revalidate window).
//   - Stale:       return cached HTML immediately AND kick off background regen.
//   - revalidate <= 0: render every request and store nothing, like SSR.
// ---------------------------------------------------------------------------

import { normalizeLoaderHref } from "../router/loader";
import type { PageSeo } from "../router/seo";
import { createLruCache } from "./lru";

export type ISRCacheStatus = "miss" | "hit" | "stale";

export interface ISRResult {
  html: string;
  cacheStatus: ISRCacheStatus;
  headers: Record<string, string>;
}

/** What one fill of an ISR page produced. `answer`: the loader answered (a redirect, a 404). */
export type ISRFill =
  | {
      kind: "page";
      html: string;
      data: unknown;
      cacheable: boolean;
      title?: string;
      seo?: PageSeo;
    }
  | { kind: "answer" };

export type ISRPageResult =
  | {
      kind: "page";
      html: string;
      status: "MISS" | "HIT" | "STALE" | "BYPASS";
      headers: Record<string, string>;
      /** The document title resolved with the HTML, cached with it (PRD-125). */
      title?: string;
      /** The description and image resolved with the HTML, cached with it (PRD-127). */
      seo?: PageSeo;
    }
  | { kind: "answer" };

interface ISRCacheEntry {
  html: string;
  data: unknown;
  title?: string;
  seo?: PageSeo;
  generatedAt: number;
  regenerating: boolean;
}

/** How many pages each page cache holds before evicting, unless `cache.maxEntries` says otherwise. */
export const DEFAULT_CACHE_MAX_ENTRIES = 1000;

/** The longest s-maxage sent, one year: a CDN treats more as forever anyway. */
const MAX_S_MAXAGE = 31_536_000;

const BYPASS_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-store",
  "X-Fast-Cache": "BYPASS",
};

const isrCache = createLruCache<ISRCacheEntry>(DEFAULT_CACHE_MAX_ENTRIES);

/** Bounds the ISR cache; entries over the bound are evicted least recently used first. */
export function setISRCacheLimit(maxEntries: number): void {
  isrCache.setMaxEntries(maxEntries);
}

// Test helper: clears all cached entries.
export function _clearISRCache(): void {
  isrCache.clear();
}

// Test helper.
export function _isrCacheSize(): number {
  return isrCache.size;
}

/**
 * The ISR and PPR cache key: the path plus the query string with its parameters
 * sorted, so `?b=2&a=1` and `?a=1&b=2` share an entry and `?q=a` and `?q=b` do not.
 */
export function pageCacheKey(url: URL): string {
  return normalizeLoaderHref(url.pathname + url.search);
}

function cacheHeaders(
  revalidate: number,
  status: "MISS" | "HIT" | "STALE",
): Record<string, string> {
  const maxAge = Math.min(Math.ceil(revalidate), MAX_S_MAXAGE);
  return {
    "Cache-Control": `public, s-maxage=${maxAge}, stale-while-revalidate=86400`,
    "X-Fast-Cache": status,
  };
}

/** A fresh entry's loader data, so a client navigation's data request is served from the cache. */
export function _cachedISRData(
  cacheKey: string,
  revalidate: number,
): { found: true; data: unknown } | { found: false } {
  if (!(revalidate > 0)) return { found: false };
  const cached = isrCache.get(cacheKey);
  if (cached === undefined) return { found: false };
  if ((Date.now() - cached.generatedAt) / 1000 > revalidate) return { found: false };
  return { found: true, data: cached.data };
}

/**
 * The ISR cycle the page pipeline uses. A fill that is not cacheable (it read
 * the request) is served once as BYPASS. A regeneration that is not cacheable,
 * or that ends in a loader answer, drops the entry, so the next request fills
 * again and gets that BYPASS or answer live. A fill that throws stores nothing.
 */
export async function _handleISRPage(
  cacheKey: string,
  revalidate: number,
  fill: (phase: "fill" | "regeneration") => Promise<ISRFill>,
): Promise<ISRPageResult> {
  // `!(x > 0)` rather than `x <= 0` so NaN is never cached either.
  if (!(revalidate > 0)) {
    const result = await fill("fill");
    if (result.kind === "answer") return result;
    return {
      kind: "page",
      html: result.html,
      status: "MISS",
      headers: { "X-Fast-Cache": "MISS" },
      title: result.title,
      seo: result.seo,
    };
  }

  const now = Date.now();
  const cached = isrCache.get(cacheKey);

  if (!cached) {
    const result = await fill("fill");
    if (result.kind === "answer") return result;
    if (!result.cacheable) {
      return {
        kind: "page",
        html: result.html,
        status: "BYPASS",
        headers: { ...BYPASS_HEADERS },
        title: result.title,
        seo: result.seo,
      };
    }
    isrCache.set(cacheKey, {
      html: result.html,
      data: result.data,
      title: result.title,
      seo: result.seo,
      generatedAt: now,
      regenerating: false,
    });
    return {
      kind: "page",
      html: result.html,
      status: "MISS",
      headers: cacheHeaders(revalidate, "MISS"),
      title: result.title,
      seo: result.seo,
    };
  }

  const ageSeconds = (now - cached.generatedAt) / 1000;

  if (ageSeconds <= revalidate) {
    return {
      kind: "page",
      html: cached.html,
      status: "HIT",
      headers: cacheHeaders(revalidate, "HIT"),
      title: cached.title,
      seo: cached.seo,
    };
  }

  if (!cached.regenerating) {
    cached.regenerating = true;
    fill("regeneration")
      .then((result) => {
        // A loader answer or a per-user render: the cached copy no longer
        // stands for the page, so the next request starts over.
        if (result.kind === "answer" || !result.cacheable) {
          if (Object.is(isrCache.get(cacheKey), cached)) isrCache.delete(cacheKey);
          return;
        }
        isrCache.set(cacheKey, {
          html: result.html,
          data: result.data,
          title: result.title,
          seo: result.seo,
          generatedAt: Date.now(),
          regenerating: false,
        });
      })
      .catch((error: unknown) => {
        // The stale copy stays, and clearing the flag lets the next request retry.
        cached.regenerating = false;
        console.error(`[isr] Regenerating ${cacheKey} failed; serving the stale copy.`, error);
      });
  }

  return {
    kind: "page",
    html: cached.html,
    status: "STALE",
    headers: cacheHeaders(revalidate, "STALE"),
    title: cached.title,
    seo: cached.seo,
  };
}

// Handle an ISR request for the given cache key.
// `revalidate` is in seconds. `renderFn` produces the HTML string; when it
// throws, nothing is stored and the error reaches the caller.
export async function handleISRRequest(
  cacheKey: string,
  revalidate: number,
  renderFn: () => Promise<string>,
): Promise<ISRResult> {
  const result = await _handleISRPage(cacheKey, revalidate, async () => ({
    kind: "page",
    html: await renderFn(),
    data: undefined,
    cacheable: true,
  }));
  // renderFn never answers, so the result is always a page.
  if (result.kind === "answer") throw new Error("ISR render answered without a page");
  const cacheStatus: ISRCacheStatus =
    result.status === "HIT" ? "hit" : result.status === "STALE" ? "stale" : "miss";
  return { html: result.html, cacheStatus, headers: result.headers };
}
