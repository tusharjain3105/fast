# Solution Note — PRD-38: PPR Stability Tests

**Type:** feature (test-coverage / correctness hardening)
**Services:** `@fast/core` (tests only)
**Date:** 2026-06-17

## Problem Statement

PRD-12 shipped PPR's happy path. This PRD closes stability gaps with **tests only**
(per the SPEC constraint — no new source files or API changes): concurrent render
isolation, nested `<Dynamic>` holes, missing-prop edge cases, multi-hole ID
determinism, and state-leak prevention between calls.

## Why this PRD now (loop pick)

The auth thread (22→24) is done. The other SPEC'd pending items collide with the
user's uncommitted WIP: the **client runtime** (32–36) is exactly the in-flight
`hydrate.ts`/`env.ts`/`cli/index.ts`/`node.ts` work, and **Studio** (28) wires into
the dev CLI (`cli/index.ts`, WIP) and needs the not-yet-finished client runtime for
its interactive UI. PRD-38 touches only `packages/core/tests/ssr/` and stable,
committed source (`ssr/ppr.ts`, `dom/dynamic.ts`, `ssr/render.ts`) — zero collision.

## Proposed Solution

A single new test file `packages/core/tests/ssr/ppr-stability.test.ts` covering the
five areas from the SPEC, matching existing SSR test conventions (`renderToString`/
`renderPPRShell`/`renderPPRHoles`/`patchDynamicHoles`, `_resetDynamicIds()` before
each pass, happy-dom only where DOM mode is exercised).

1. **Concurrent render isolation** — fire two `renderPPRShell` via `Promise.all`;
   assert each independently yields `d0` (counter resets per call). Also concurrent
   shell + holes on one factory with no cross-contamination. **Document** the known
   limitation (module-level `_pprShellMode`/`_pprHolesCaptureMode`/`_dynamicIdCounter`
   have no depth-counter guard, unlike `renderToString`'s `_renderDepth`) — per the
   SPEC, this is documented, not fixed (tests-only).
2. **Nested `<Dynamic>`** — outer `d0` / inner `d1` depth-first; both fallbacks in
   shell, real content absent; holes Map has both with correct children; `patchDynamicHoles`
   replaces both.
3. **Missing-prop edge cases** — no fallback / no children / neither; DOM mode with
   and without children — no throw, structurally valid (per the SPEC table).
4. **Multi-hole ID determinism** — three holes → `d0/d1/d2` in both passes regardless
   of order; `patchDynamicHoles` fills all three; static content unchanged.
5. **State-leak prevention** — after a throwing PPR call, mode flags are `false`; a
   subsequent plain `renderToString` shows no `data-dynamic-id` and renders `<Dynamic>`
   children directly.

### Why this approach
Honours the SPEC's explicit "tests only" constraint; hardens confidence in PPR without
risking the rendering pipeline or colliding with in-flight work.

## Scope

### In Scope
- One test file exercising the five areas above
- Reading the actual `ppr.ts`/`dynamic.ts` internals so assertions match real behaviour
- A documented note (in-test comment) on the concurrency limitation

### Out of Scope
- Any source change to `ppr.ts` / `dynamic.ts` / `render.ts` (SPEC constraint)
- An actual concurrency fix (depth-counter guard) — see open question

## Files & Components Affected

| File | Change |
|---|---|
| `packages/core/tests/ssr/ppr-stability.test.ts` | Add (only file) |

## Edge Cases & Risks
- **Concurrency test may reveal real interleaving.** If `renderPPRShell` does its work
  synchronously before any `await`, `Promise.all` won't interleave and both yield `d0`
  (test passes). If it awaits mid-render, flags corrupt — the test would then assert/
  document the limitation rather than a clean pass. I'll align the test to the actual
  implementation after reading it, and document honestly (no silent skips).
- **DOM-mode cases** require happy-dom registration like other DOM tests.

## Dependencies
- None. No new packages, no source changes.

## Testing Strategy
The deliverable *is* tests. They pass with `bun test packages/core/tests/ssr/ppr-stability.test.ts`
and the full suite stays green; `bun check` clean.

## Open Questions
1. **Concurrency: document vs fix.** The SPEC says "tests only / document the
   limitation," but the overview lists "concurrent render isolation" as a gap being
   "closed." I'll **document** it (honour the explicit tests-only constraint) and, if
   the concurrency genuinely interleaves, propose an optional follow-up PRD to add a
   depth-counter guard to `ppr.ts`/`dynamic.ts`. OK to keep this PRD tests-only? *(rec: yes)*
