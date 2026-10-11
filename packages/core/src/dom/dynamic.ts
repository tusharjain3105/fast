// ---------------------------------------------------------------------------
// dom/dynamic.ts — <Dynamic> component for Partial Pre-Rendering (PPR).
//
// Dynamic marks a subtree as a "dynamic hole" that is filled at request time:
//   - During static shell pre-render (PPR build), renders `fallback` and
//     emits a data-dynamic-id marker for client patching.
//   - During PPR holes capture, emits comment-delimited children HTML for
//     extraction and streaming to the client.
//   - During normal SSR request or DOM rendering, renders `children` directly.
// ---------------------------------------------------------------------------

import { _ssrStringMode } from "../reactivity/env";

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

export function Dynamic({ children, fallback }: DynamicProps): Node {
  if (_pprShellMode && _ssrStringMode) {
    // Static shell: render fallback with a data-dynamic-id marker so the
    // client knows where to patch dynamic content. Children are never called.
    const id = `d${_dynamicIdCounter++}`;
    return `<div data-dynamic-id="${id}">${contentToHtml(fallback)}</div>` as unknown as Node;
  }

  if (_pprHolesCaptureMode && _ssrStringMode) {
    // Holes capture: wrap children with comment markers so renderPPRHoles()
    // can extract each hole's HTML from the full render output.
    const id = `d${_dynamicIdCounter++}`;
    const childrenHtml = contentToHtml(children);
    return `<!--dynamic-hole:${id}-->${childrenHtml}<!--/dynamic-hole:${id}-->` as unknown as Node;
  }

  if (_ssrStringMode) {
    // Normal SSR request — Dynamic is a no-op; render children directly.
    return contentToHtml(children) as unknown as Node;
  }

  // DOM mode — return children or an empty fragment.
  const node = resolveContent(children);
  if (node instanceof Node) return node;
  return document.createDocumentFragment() as Node;
}
