// ---------------------------------------------------------------------------
// dom/dynamic.ts — <Dynamic> component for Partial Pre-Rendering (PPR).
//
// Dynamic marks a subtree as a "dynamic hole" that is filled at request time:
//   - During static shell pre-render (PPR build), renders `fallback` and
//     emits a data-dynamic-id marker for client patching.
//   - During PPR holes capture, emits comment-delimited children HTML for
//     extraction and streaming to the client.
//   - During normal SSR request or DOM rendering, renders `children` directly.
//   - During hydration of a PPR page, leaves the hole for its own scoped
//     hydration once the hole's content is patched in (PRD-103).
// ---------------------------------------------------------------------------

import {
  _getHydrationRoot,
  _getIdCounters,
  _setIdCounters,
  _ssrStringMode,
  isHydrating,
} from "../reactivity/env";

// ---------------------------------------------------------------------------
// Flags set by renderPPRShell() and renderPPRHoles() in ppr.ts.
// ---------------------------------------------------------------------------
export let _pprShellMode = false;
export let _pprHolesCaptureMode = false;

export function _setPPRShellMode(value: boolean): void {
  _pprShellMode = value;
}

export function _setPPRHolesCaptureMode(value: boolean): void {
  _pprHolesCaptureMode = value;
}

// Counter for stable data-dynamic-id values. Reset before each PPR render so
// shell and holes renders assign the same IDs to the same Dynamic calls.
let _dynamicIdCounter = 0;

export function _resetDynamicIds(): void {
  _dynamicIdCounter = 0;
}

/** Set on a hole once its content is patched in, so hydration knows it can adopt it. */
export const DYNAMIC_READY_ATTRIBUTE = "data-dynamic-ready";

/** Dispatched on `document` after holes are patched in. */
export const DYNAMIC_PATCHED_EVENT = "fast:dynamic";

/** A hole found during hydration, hydrated on its own once its content is in. */
export interface PendingHole {
  el: Element;
  render: () => void;
}

const pendingHoles: PendingHole[] = [];

/** The holes the last hydration run found, handed over once. */
export function _takePendingHoles(): PendingHole[] {
  return pendingHoles.splice(0, pendingHoles.length);
}

// ---------------------------------------------------------------------------
// Dynamic component
// ---------------------------------------------------------------------------
// The compiler wraps JSX children (and a markup fallback) in a thunk so the PPR
// shell never builds the children (PRD-101). A Node still works for h() calls.
type DynamicContent = Node | (() => Node);

export interface DynamicProps {
  children?: DynamicContent;
  fallback?: DynamicContent;
}

function resolveContent(content: DynamicContent | undefined): Node | undefined {
  return typeof content === "function" ? content() : content;
}

function contentToHtml(content: DynamicContent | undefined): string {
  const node = resolveContent(content);
  return node != null ? String(node) : "";
}

// A hole's content is hydrated on its own, with ids from zero, and the client
// never builds the fallback. So both render with ids numbered apart from the
// page's, and the page after the hole is numbered as the client numbers it.
function renderApart(content: DynamicContent | undefined): string {
  const outer = _getIdCounters();
  _setIdCounters([0, 0, 0]);
  try {
    return contentToHtml(content);
  } finally {
    _setIdCounters(outer);
  }
}

export function Dynamic({ children, fallback }: DynamicProps): Node {
  if (_pprShellMode && _ssrStringMode) {
    // Static shell: render fallback with a data-dynamic-id marker so the
    // client knows where to patch dynamic content. Children are never called.
    const id = `d${_dynamicIdCounter++}`;
    return `<div data-dynamic-id="${id}">${renderApart(fallback)}</div>` as unknown as Node;
  }

  if (_pprHolesCaptureMode && _ssrStringMode) {
    // Holes capture: wrap children with comment markers so renderPPRHoles()
    // can extract each hole's HTML from the full render output.
    const id = `d${_dynamicIdCounter++}`;
    const childrenHtml = renderApart(children);
    return `<!--dynamic-hole:${id}-->${childrenHtml}<!--/dynamic-hole:${id}-->` as unknown as Node;
  }

  if (_ssrStringMode) {
    // Normal SSR request — Dynamic is a no-op; render children directly.
    return contentToHtml(children) as unknown as Node;
  }

  if (isHydrating) {
    // A PPR shell holds this hole as a marked element. Without one the server
    // rendered the children inline (a nav partial), and they hydrate inline.
    const id = `d${_dynamicIdCounter++}`;
    const el = _getHydrationRoot()?.querySelector(`[data-dynamic-id="${id}"]`) ?? null;
    if (el !== null) {
      pendingHoles.push({ el, render: () => void resolveContent(children) });
      return document.createDocumentFragment();
    }
  }

  // DOM mode — return children or an empty fragment.
  const node = resolveContent(children);
  if (node instanceof Node) return node;
  return document.createDocumentFragment() as Node;
}
