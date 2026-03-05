// router/prefetch.ts — prefetch registry for route chunks.
//
// registerChunkUrl(routePath, fetcher) registers a function that loads the
// JS chunk for a given route. This is populated either by the route manifest
// in production or by the dev server's dynamic import map.
//
// triggerPrefetch(routePath) fires the registered fetcher once per route.
// Subsequent calls for the same route are no-ops (Set-based deduplication).
//
// On module load, this file registers itself with h.ts so that
// <a prefetch> elements automatically delegate to triggerPrefetch().

import { _registerPrefetchHandler } from "../dom/h";
import { isSSR } from "../reactivity/env";

// Wire prefetch module into h.ts at module-load time.
_registerPrefetchHandler(triggerPrefetch);

type ChunkFetcher = () => Promise<void>;

// Map from route path to its chunk-loading function.
const _chunkRegistry = new Map<string, ChunkFetcher>();

// Set of route paths whose chunks have already been (or are being) fetched.
const _prefetched = new Set<string>();

// registerChunkUrl — call this at app startup (or from the route manifest)
// to tell the prefetch system how to load each route's chunk.
export function registerChunkUrl(routePath: string, fetcher: ChunkFetcher): void {
  _chunkRegistry.set(routePath, fetcher);
}

// triggerPrefetch — call on pointerenter / focus for <a prefetch> elements.
// Idempotent: triggers at most once per route path per page lifecycle.
export function triggerPrefetch(routePath: string): void {
  // Prefetching is a client-only operation.
  if (isSSR) return;

  // Skip if already fetched or no chunk registered for this route.
  if (_prefetched.has(routePath)) return;
  const fetcher = _chunkRegistry.get(routePath);
  if (!fetcher) return;

  _prefetched.add(routePath);
  // Fire and forget — errors are silently swallowed since prefetch failures
  // are not user-visible (the chunk will be fetched on navigation if needed).
  fetcher().catch(() => {
    // Remove from the set so a retry is possible on the next hover/focus.
    _prefetched.delete(routePath);
  });
}

// ---------------------------------------------------------------------------
// Test-only helpers (underscore prefix = internal / test use only)
// ---------------------------------------------------------------------------
export function _clearPrefetchRegistry(): void {
  _chunkRegistry.clear();
  _prefetched.clear();
}

export function _getPrefetchRegistry(): Set<string> {
  return _prefetched;
}
