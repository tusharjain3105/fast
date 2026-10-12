// ---------------------------------------------------------------------------
// ssr/isr.ts: Incremental Static Regeneration (ISR) for Fast.
//
// handleISRRequest() implements stale-while-revalidate:
//   - Cache miss:  render → store → return fresh HTML.
//   - Cache hit:   return cached HTML immediately (within revalidate window).
//   - Stale:       return cached HTML immediately AND kick off background regen.
//   - revalidate <= 0: render every request and store nothing, like SSR.
// ---------------------------------------------------------------------------

import { createLruCache } from "./lru";

export type ISRCacheStatus = "miss" | "hit" | "stale";

export interface ISRResult {
  html: string;
  cacheStatus: ISRCacheStatus;
  headers: Record<string, string>;
}

interface ISRCacheEntry {
  html: string;
  generatedAt: number;
  regenerating: boolean;
}

/** How many pages the ISR and PPR caches each hold before evicting, unless `cache.maxEntries` says otherwise. */
export const DEFAULT_CACHE_MAX_ENTRIES = 1000;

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
  const params = new URLSearchParams(url.search);
  params.sort();
  const query = params.toString();
  return query === "" ? url.pathname : `${url.pathname}?${query}`;
}

function cacheHeaders(
  revalidate: number,
  status: "MISS" | "HIT" | "STALE",
): Record<string, string> {
  return {
    "Cache-Control": `public, s-maxage=${Math.ceil(revalidate)}, stale-while-revalidate=86400`,
    "X-Fast-Cache": status,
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
  // `!(x > 0)` rather than `x <= 0` so NaN is never cached either.
  if (!(revalidate > 0)) {
    const html = await renderFn();
    return { html, cacheStatus: "miss", headers: { "X-Fast-Cache": "MISS" } };
  }

  const now = Date.now();
  const cached = isrCache.get(cacheKey);

  if (!cached) {
    const html = await renderFn();
    isrCache.set(cacheKey, { html, generatedAt: now, regenerating: false });
    return { html, cacheStatus: "miss", headers: cacheHeaders(revalidate, "MISS") };
  }

  const ageSeconds = (now - cached.generatedAt) / 1000;

  if (ageSeconds <= revalidate) {
    return { html: cached.html, cacheStatus: "hit", headers: cacheHeaders(revalidate, "HIT") };
  }

  if (!cached.regenerating) {
    cached.regenerating = true;
    renderFn()
      .then((html) => {
        isrCache.set(cacheKey, { html, generatedAt: Date.now(), regenerating: false });
      })
      .catch((error: unknown) => {
        // The stale copy stays, and clearing the flag lets the next request retry.
        cached.regenerating = false;
        console.error(`[isr] Regenerating ${cacheKey} failed; serving the stale copy.`, error);
      });
  }

  return { html: cached.html, cacheStatus: "stale", headers: cacheHeaders(revalidate, "STALE") };
}
