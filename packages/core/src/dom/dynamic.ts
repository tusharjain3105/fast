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
export interface DynamicProps {
  children?: Node;
  fallback?: Node;
}

export function Dynamic({ children, fallback }: DynamicProps): Node {
  if (_pprShellMode && _ssrStringMode) {
    // Static shell: render fallback with a data-dynamic-id marker so the
    // client knows where to patch dynamic content.
    const id = `d${_dynamicIdCounter++}`;
    const fallbackHtml = fallback != null ? String(fallback) : "";
    return `<div data-dynamic-id="${id}">${fallbackHtml}</div>` as unknown as Node;
  }

  if (_pprHolesCaptureMode && _ssrStringMode) {
    // Holes capture: wrap children with comment markers so renderPPRHoles()
    // can extract each hole's HTML from the full render output.
    const id = `d${_dynamicIdCounter++}`;
    const childrenHtml = children != null ? String(children) : "";
    return `<!--dynamic-hole:${id}-->${childrenHtml}<!--/dynamic-hole:${id}-->` as unknown as Node;
  }

  if (_ssrStringMode) {
    // Normal SSR request — Dynamic is a no-op; render children directly.
    return (children != null ? String(children) : "") as unknown as Node;
  }

  // DOM mode — return children or an empty fragment.
  if (children instanceof Node) return children;
  return document.createDocumentFragment() as Node;
}
