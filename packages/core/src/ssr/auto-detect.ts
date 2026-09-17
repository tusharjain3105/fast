// ---------------------------------------------------------------------------
// ssr/auto-detect.ts — Render mode auto-detection for Fast.
//
// detectRenderMode() performs conservative static analysis of page source
// to infer the appropriate render mode:
//   - Fast.server.session / cookies / headers → 'ssr'  (highest specificity)
//   - url.params / params.* deps only           → 'isr'
//   - No reactive deps whatsoever               → 'static'
//   - Ambiguous reactive deps                   → 'ssr'  (conservative default)
//
// Explicit `render` field in RouteConfig always overrides auto-detection.
//
// NOT WIRED UP, ON PURPOSE. The CLI decides render mode from an explicit
// `renderMode` export on the page (cli/src/index.ts). This module is the
// alternative that was not chosen, kept because PRD-38 recorded a hazard that
// only matters if it is ever adopted: a unified route file contains its handler
// too, so a `Fast.server.session` read inside GET would drag an otherwise-static
// page to per-request rendering. Whoever wires this up must feed it the stripped
// page source, and packages/cli/tests/render-mode-stripping.test.ts is the test
// that says so.
//
// Deliberately absent from the @fast/core barrel: exporting an unused mechanism
// as public API invites someone to build on a path the framework does not honour.
// ---------------------------------------------------------------------------

import type { RenderMode } from "../router/routes";

// Ordered from most to least specific.
// If ambiguous (has reactive deps but not clearly param-only), default to 'ssr'.
export function detectRenderMode(pageSource: string): RenderMode {
  // Highest priority: server context deps → must be SSR per-request.
  if (/Fast\.server\.(session|cookies|headers)/.test(pageSource)) {
    return "ssr";
  }

  // Param-only deps → can be incrementally regenerated.
  if (/url\.params|params\.\w+/.test(pageSource)) {
    return "isr";
  }

  // No reactive primitives at all → fully static.
  if (!/\bcompute\b|\bstate\b|\bstore\b|\burl\b/.test(pageSource)) {
    return "static";
  }

  // Reactive deps present but ambiguous — default to SSR for correctness.
  return "ssr";
}
