# PRD-38: PPR Stability Tests

## Overview
PRD-12 delivered PPR's happy-path implementation. This PRD closes the stability gaps: concurrent render isolation, nested `<Dynamic>` holes, missing-prop edge cases, multi-hole ID determinism, and state-leak prevention between calls. No new API surface — this is purely a test coverage and correctness hardening effort.

## What is being tested

### Concurrent render isolation
`renderPPRShell` and `renderPPRHoles` rely on three module-level variables (`_pprShellMode`, `_pprHolesCaptureMode`, `_dynamicIdCounter`) with no depth-counter guard. Unlike `renderToString`, which has a `_renderDepth` counter protecting against concurrent invocations, concurrent PPR calls can corrupt each other's mode flags and produce mismatched IDs. Tests must expose this and verify correctness for sequential use; the known limitation must be documented.

### Nested `<Dynamic>` holes
```tsx
<Dynamic fallback={<span>OuterSkeleton</span>}>
  <Dynamic fallback={<span>InnerSkeleton</span>}>
    <p>Real content</p>
  </Dynamic>
</Dynamic>
```
- Shell pass: outer gets `d0`, inner gets `d1`; both fallbacks appear; real content absent
- Holes pass: `d0` and `d1` entries in the Map; each contains the correct children HTML
- `patchDynamicHoles` replaces both positions correctly

### Edge cases — missing props
| Scenario | Shell expectation | Holes expectation |
|---|---|---|
| No `fallback` | `data-dynamic-id` present, empty inner HTML | no crash |
| No `children` | fallback rendered normally | holes entry is empty string |
| Neither prop | structurally valid output | no crash |
| DOM mode, no `children` | returns `DocumentFragment` | — |
| DOM mode, with `children` node | returns the node directly | — |

### Multi-hole ID determinism
Three `<Dynamic>` components in a single page must produce `d0 / d1 / d2` in both the shell pass and the holes pass, regardless of which pass runs first. `_resetDynamicIds()` is the contract boundary — it must be called before each pass to guarantee determinism.

### State leak prevention
After any PPR call — including one that throws — `_pprShellMode` and `_pprHolesCaptureMode` must be `false`. A subsequent plain `renderToString` must not inherit PPR behaviour (no `data-dynamic-id` in output, `<Dynamic>` renders children directly).

## Constraints
- No new source files or API changes — tests only, in `packages/core/tests/ssr/`
- Tests may live in a new file `ppr-stability.test.ts` alongside the existing `render-modes.test.ts`
- All tests must pass with `bun test packages/core/tests/ssr/ppr-stability.test.ts`

## Relationships
- PRD-12 (Rendering Modes) — this PRD extends its test suite
- `packages/core/src/ssr/ppr.ts` — `renderPPRShell`, `renderPPRHoles`, `patchDynamicHoles`
- `packages/core/src/dom/dynamic.ts` — `Dynamic`, `_pprShellMode`, `_pprHolesCaptureMode`, `_dynamicIdCounter`
- `packages/core/src/ssr/render.ts` — `renderToString` (used to verify no state bleed)
