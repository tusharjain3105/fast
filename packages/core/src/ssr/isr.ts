// ---------------------------------------------------------------------------
// ssr/isr.ts — Incremental Static Regeneration (ISR) for Fast.
//
// handleISRRequest() implements stale-while-revalidate:
//   - Cache miss:  render → store → return fresh HTML.
//   - Cache hit:   return cached HTML immediately (within revalidate window).
//   - Stale:       return cached HTML immediately AND kick off background regen.
// ---------------------------------------------------------------------------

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

const _isrCache = new Map<string, ISRCacheEntry>();

// Test helper — clears all cached entries.
export function _clearISRCache(): void {
  _isrCache.clear();
}

// Handle an ISR request for the given cache key.
// `revalidate` is in seconds. `renderFn` produces the HTML string.
export async function handleISRRequest(
  cacheKey: string,
  revalidate: number,
  renderFn: () => Promise<string>,
): Promise<ISRResult> {
  const now = Date.now();
  const cached = _isrCache.get(cacheKey);

  const cacheControlHeader = `s-maxage=${revalidate}, stale-while-revalidate`;

  if (!cached) {
    // Cache miss — render synchronously.
    const html = await renderFn();
    _isrCache.set(cacheKey, { html, generatedAt: now, regenerating: false });
    return {
      html,
      cacheStatus: "miss",
      headers: { "Cache-Control": cacheControlHeader },
    };
  }

  const ageSeconds = (now - cached.generatedAt) / 1000;

  if (ageSeconds <= revalidate) {
    // Within revalidate window — serve cached HTML.
    return {
      html: cached.html,
      cacheStatus: "hit",
      headers: { "Cache-Control": cacheControlHeader, "X-Cache": "HIT" },
    };
  }

  // Stale — serve immediately and trigger background regeneration.
  if (!cached.regenerating) {
    cached.regenerating = true;
    // Fire-and-forget: update cache when fresh HTML is ready.
    renderFn()
      .then((html) => {
        _isrCache.set(cacheKey, { html, generatedAt: Date.now(), regenerating: false });
      })
      .catch(() => {
        // On failure, reset flag so next request can retry.
        const entry = _isrCache.get(cacheKey);
        if (entry) entry.regenerating = false;
      });
  }

  return {
    html: cached.html,
    cacheStatus: "stale",
    headers: { "Cache-Control": cacheControlHeader, "X-Cache": "STALE" },
  };
}
