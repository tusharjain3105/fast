// dom/lazy-component.ts — <Lazy> component for deferred rendering.
//
// <Lazy component={descriptor} fallback={<Spinner />} /> shows `fallback`
// while the chunk loads, then swaps it reactively for the resolved component.
//
// Uses state() to bridge the async loader result into reactive DOM updates —
// the same loading/success/error observable pattern as query() but without
// the abort/dedup overhead that would be excessive for a one-shot mount load.

import type { LazyDescriptor } from "../lazy";
import {
  buildInCleanupScope,
  createCleanupScope,
  getCleanupScope,
  onScopeDispose,
} from "../reactivity/cleanup";
import { isSSR } from "../reactivity/env";
import { state } from "../reactivity/state";
import type { FastComponent } from "./h";

export interface LazyProps {
  component: LazyDescriptor;
  fallback?: Node;
  // Extra props are forwarded to the loaded component.
  [key: string]: unknown;
}

// Remove all nodes between two comment anchor nodes.
function clearBetween(start: Comment, end: Comment): void {
  const parent = start.parentNode;
  if (!parent) return;
  let node = start.nextSibling;
  while (node && node !== end) {
    const next = node.nextSibling;
    parent.removeChild(node);
    node = next;
  }
}

export function Lazy({ component, fallback, ...passThroughProps }: LazyProps): Node {
  // SSR: lazy loading is client-only per SPEC. Return the fallback (or null)
  // so the server-rendered HTML always has something meaningful.
  if (isSSR) return (fallback ?? null) as Node;

  // Anchor pair for DOM manipulation — avoids an extra wrapper element.
  const start = document.createComment("lazy-start");
  const end = document.createComment("lazy-end");
  const frag = document.createDocumentFragment();
  frag.appendChild(start);
  if (fallback) frag.appendChild(fallback);
  frag.appendChild(end);

  // The loaded component renders in a scope of its own, inside the part of the
  // page this Lazy sits in; once that part is gone, a late load renders nothing.
  const loadedCleanup = createCleanupScope(getCleanupScope());
  let gone = false;
  onScopeDispose(() => {
    gone = true;
  });

  // Reactive signals — subscriptions below drive the DOM swap.
  const loadedFn = state<FastComponent | null>(null);
  const loadError = state<Error | null>(null);

  // Start the dynamic import. Bridges the Promise result into state signals
  // so subscribe() callbacks can reactively update the DOM.
  component.loader().then(
    (mod) => {
      loadedFn.value = mod.default as FastComponent;
    },
    (err: unknown) => {
      loadError.value = err instanceof Error ? err : new Error(String(err));
    },
  );

  // Swap fallback for the loaded component when the import resolves.
  loadedFn.subscribe((fn) => {
    if (!fn || gone) return;
    clearBetween(start, end);
    const parent = start.parentNode;
    if (!parent) return;
    parent.insertBefore(
      buildInCleanupScope(loadedCleanup, () => fn(passThroughProps)),
      end,
    );
  });

  // On load error, replace fallback with a comment node carrying the message.
  // The parent error boundary (if any) can catch via its own mechanisms.
  loadError.subscribe((err) => {
    if (!err) return;
    clearBetween(start, end);
    const parent = start.parentNode;
    if (!parent) return;
    parent.insertBefore(document.createComment(`lazy-error: ${err.message}`), end);
  });

  return frag;
}
