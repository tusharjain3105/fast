# PRD - PRD-94: For updates touch only what changed

**Type:** performance fix
**Services:** `@fast/core`
**Depends on:** PRD-91 (effects that re-run do not pile up), because both change how rows track
**Approved:** 2026-10-11 (PM, on the user's delegation)

## Overview

PRD-79's first clean client run (js-framework-benchmark, keyed, 2026-10-11, medians in ms) puts
Fast behind Solid, Svelte, React and Vue on every list update that is not a plain append:

| Benchmark | Fast | Solid | Svelte | React | Vue |
|---|---|---|---|---|---|
| swap rows | 174.8 | 20.4 | 20.8 | 144.4 | 21.1 |
| remove one row | 43.9 | 15.5 | 15.9 | 18.0 | 17.3 |
| create 1k | 42.2 | 29.2 | 29.9 | 36.4 | 34.2 |
| append 1k to 1k | 58.8 | 34.2 | 35.2 | 41.7 | 37.5 |

The bench implementer read the cause in `For`'s `update()`: it calls `renderFn` for every item on
each update and discards most results, moves rows by walking the list backwards, and checks
removals in O(n^2). A framework built on "only the changed node updates" should win these.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Algorithm | Keyed reconciliation that renders only new keys, removes only gone keys, and moves rows with a longest-increasing-subsequence pass | Keep re-rendering and optimise the walk |
| Target | Within 1.2x of Solid on swap rows, remove row, create and append in PRD-79's `client` suite on the same machine | Beat React only |
| Off switch | None: a performance fix with no behaviour change | |

## Functional requirements

**FR1 Render only new rows.** An update calls `renderFn` once per key that was not present before,
and never for a kept key.

**FR2 Minimal moves.** Reordering moves the fewest rows (LIS), and removing a row is O(1) per row
removed after an O(n) key pass.

**FR3 Same behaviour.** Every existing `For` test, the PRD-84 hydration-by-row tests, fragment and
`Show`-root rows, and unkeyed index matching behave exactly as before.

## Testing

- Core tests counting `renderFn` calls and DOM moves for swap, remove, insert, reverse and replace.
- PRD-79 `bun run bench client` before and after, saved and compared.
- Core and CLI suites, every e2e config.

## Out of scope

- Re-rendering a row whose item changed in place (documented behaviour, see the docs).
