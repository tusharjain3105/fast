// router/prefetch.ts — prefetch registry for route chunks.
//
// registerChunkUrl(routePath, fetcher) registers a function that loads the
// JS chunk for a given route. This is populated either by the route manifest
// in production or by the dev server's dynamic import map.
//
// triggerPrefetch(routePath) fires the registered fetcher once per route.
// Subsequent calls for the same route are no-ops (Set-based deduplication).
// With none registered, an href to a lazy file route (PRD-69) preloads that
// route's modules: fetched and parsed, not run, so its queries wait for the visit.
//
// On module load, this file registers itself with h.ts so that
// <a prefetch> elements automatically delegate to triggerPrefetch().

import { _registerPrefetchHandler } from "../dom/h";
import { isSSR } from "../reactivity/env";
import { matchRoute, routeLoaded } from "./routes";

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
  const fetcher = _chunkRegistry.get(routePath) ?? routeModulesFetcher(routePath);
  if (!fetcher) return;

  _prefetched.add(routePath);
  // Fire and forget — errors are silently swallowed since prefetch failures
  // are not user-visible (the chunk will be fetched on navigation if needed).
  fetcher().catch(() => {
    // Remove from the set so a retry is possible on the next hover/focus.
    _prefetched.delete(routePath);
  });
}

// Module URLs already given a modulepreload link: two links to one route share them.
const _preloadedModules = new Set<string>();

function routeModulesFetcher(href: string): ChunkFetcher | undefined {
  let target: URL;
  try {
    target = new URL(href, window.location.href);
  } catch {
    return undefined;
  }
  // Another site's path can look like one of ours.
  if (target.origin !== window.location.origin) return undefined;
  const match = matchRoute(target.pathname);
  if (match === null || routeLoaded(match.route)) return undefined;
  const modules = match.route.preload ?? [];
  if (modules.length === 0) return undefined;
  return () => {
    for (const module of modules) preloadModule(module);
    return Promise.resolve();
  };
}

// modulepreload rather than import(): an imported route module runs, and with it any
// module-level query() the visitor may never need.
function preloadModule(href: string): void {
  if (_preloadedModules.has(href)) return;
  _preloadedModules.add(href);
  const link = document.createElement("link");
  link.rel = "modulepreload";
  // A policy with a nonce lists it; a script-made link is allowed by 'strict-dynamic' too.
  const nonce = pageNonce();
  if (nonce !== "") link.setAttribute("nonce", nonce);
  link.href = href;
  document.head.appendChild(link);
}

// A browser hides a parsed nonce attribute's value; the property still has it.
function pageNonce(): string {
  const script = document.querySelector<HTMLScriptElement>("script[nonce]");
  if (script === null) return "";
  return script.nonce || (script.getAttribute("nonce") ?? "");
}

// ---------------------------------------------------------------------------
// Test-only helpers (underscore prefix = internal / test use only)
// ---------------------------------------------------------------------------
export function _clearPrefetchRegistry(): void {
  _chunkRegistry.clear();
  _prefetched.clear();
  _preloadedModules.clear();
}

export function _getPrefetchRegistry(): Set<string> {
  return _prefetched;
}
