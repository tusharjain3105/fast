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

import { type CleanupScope, getCleanupScope } from "../reactivity/cleanup";
import {
  _currentRenderIds,
  _getHydrationRoot,
  _getIdCounters,
  _scopedRenderIds,
  _setIdCounters,
  _ssrStringMode,
  isHydrating,
  type PPRMode,
} from "../reactivity/env";
import { _queryOutsideTrustedHtml } from "./trusted-html";

// ---------------------------------------------------------------------------
// Flags set by renderPPRShell() and renderPPRHoles() in ppr.ts. A render takes
// the mode they hold when it starts and keeps it in its own ids, so a render
// that is still running is not switched by another one starting or ending.
// ---------------------------------------------------------------------------
export let _pprShellMode = false;
export let _pprHolesCaptureMode = false;

export function _setPPRShellMode(value: boolean): void {
  _pprShellMode = value;
}

export function _setPPRHolesCaptureMode(value: boolean): void {
  _pprHolesCaptureMode = value;
}

/** The PPR pass a render starting now belongs to. */
export function _pprModeNow(): PPRMode {
  if (_pprShellMode) return "shell";
  return _pprHolesCaptureMode ? "holes" : null;
}

// Stable data-dynamic-id values: each render numbers from zero in its own ids,
// so shell and holes renders assign the same IDs to the same Dynamic calls.
export function _resetDynamicIds(): void {
  _currentRenderIds().dynamic = 0;
}

function nextDynamicId(): string {
  return `d${_currentRenderIds().dynamic++}`;
}

/** Set on a hole once its content is patched in, so hydration knows it can adopt it. */
export const DYNAMIC_READY_ATTRIBUTE = "data-dynamic-ready";

/** Dispatched on `document` after holes are patched in. */
export const DYNAMIC_PATCHED_EVENT = "fast:dynamic";

/** A hole found during hydration, hydrated on its own once its content is in. */
export interface PendingHole {
  el: Element;
  render: () => void;
  // The part of the page the hole sits in: its content hydrates into it (PRD-141).
  scope: CleanupScope | null;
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
  // Outside a render (a test driving h() in string mode) the flags are read live.
  const scoped = _scopedRenderIds();
  const ppr = scoped === undefined ? _pprModeNow() : scoped.ppr;
  if (_ssrStringMode && Object.is(ppr, "shell")) {
    // Static shell: render fallback with a data-dynamic-id marker so the
    // client knows where to patch dynamic content. Children are never called.
    const id = nextDynamicId();
    return `<div data-dynamic-id="${id}">${renderApart(fallback)}</div>` as unknown as Node;
  }

  if (_ssrStringMode && Object.is(ppr, "holes")) {
    // Holes capture: wrap children with comment markers so renderPPRHoles()
    // can extract each hole's HTML from the full render output.
    const id = nextDynamicId();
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
    const id = nextDynamicId();
    const root = _getHydrationRoot();
    const el = root === null ? null : _queryOutsideTrustedHtml(root, `[data-dynamic-id="${id}"]`);
    if (el !== null) {
      pendingHoles.push({
        el,
        render: () => void resolveContent(children),
        scope: getCleanupScope(),
      });
      return document.createDocumentFragment();
    }
  }

  // DOM mode — return children or an empty fragment.
  const node = resolveContent(children);
  if (node instanceof Node) return node;
  return document.createDocumentFragment() as Node;
}
