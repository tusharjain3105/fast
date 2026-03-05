// lazy.ts — lazy() wrapper for deferred dynamic imports.
//
// lazy() is a thin descriptor factory. It does NOT invoke the import function
// at call time — loading is deferred until <Lazy component={...} /> mounts.
// This mirrors the React.lazy() API shape while keeping descriptor objects
// plain and framework-agnostic.

import type { FastComponent } from "./dom/h";

export interface LazyDescriptor<T = unknown> {
  // The import function supplied by the caller — called on first mount.
  readonly loader: () => Promise<{ default: FastComponent<T> }>;
  // Brand flag: distinguishes lazy descriptors from plain component functions.
  readonly _lazy: true;
}

export function lazy<T = unknown>(
  loader: () => Promise<{ default: FastComponent<T> }>,
): LazyDescriptor<T> {
  // Intentionally thin — no caching here. <Lazy> manages its own resolved
  // state per mount so multiple instances are fully independent.
  return { loader, _lazy: true };
}
