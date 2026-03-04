// Runtime environment flag. True when running on the server (no DOM).
// Exported so tests can override it to exercise both code paths.
export let isSSR: boolean = typeof globalThis.document === "undefined";

// Test-only helper — not intended for production use.
export function _setSSR(value: boolean): void {
  isSSR = value;
}

// ---------------------------------------------------------------------------
// SSR string-mode rendering — set by renderToString() in ssr/render.ts.
// When true, h() produces HTML strings instead of DOM nodes.
// ---------------------------------------------------------------------------
export let _ssrStringMode = false;

export function _setSSRStringMode(value: boolean): void {
  _ssrStringMode = value;
}

// Per-render counter for deterministic data-fast-id attributes.
// Reset at the start of each renderToString() call.
let _ssrIdCounter = 0;
const _ssrRegistry: Record<string, unknown> = {};

export function _nextSSRId(value: unknown): string {
  const id = `c${_ssrIdCounter++}`;
  _ssrRegistry[id] = value;
  return id;
}

export function _getSSRRegistry(): Record<string, unknown> {
  return { ..._ssrRegistry };
}

export function _resetSSRRegistry(): void {
  _ssrIdCounter = 0;
  for (const k in _ssrRegistry) delete _ssrRegistry[k];
}
