# PRD - PRD-90: Hydration cost grows linearly with page size

**Type:** performance fix
**Services:** `@fast/core`
**Depends on:** PRD-79 task 2 (the `self` suite measures it)
**Approved:** 2026-10-11

## Overview

PRD-79's first `self` baseline shows hydration growing far faster than the page:
100 rows hydrate in 1.4 ms, 1000 rows in about 109 ms, roughly 75x the time for
10x the rows (fast 0.2.2, bun 1.4.3, happy-dom).

The likely cause is `attachCollectedBindings`
(`packages/core/src/ssr/hydrate.ts:215`): for every collected event id it runs
`root.querySelector('[data-fast-ev="eN"]')`, a full-subtree search per binding,
so a page with n interactive elements costs n searches of an n-node tree.
happy-dom's slow selectors make the effect larger than a real browser's, but the
algorithm is quadratic either way.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Approach | Find every `data-fast-ev` element in one pass over `root` (one `querySelectorAll` or a tree walk) into an id to element map, then attach from the map | Keep per-id lookups and cache selectors (still n searches) |
| Proof | A unit test that bounds the number of subtree searches per hydration, plus the `self` suite's hydrate scenario | Benchmark only (noisy, happy-dom) |
| Off switch | None: a performance fix with no behaviour change | |

## Functional requirements

**FR1 One pass.** Hydrating a root performs a constant number of subtree
searches for event bindings, independent of how many bindings it has. Partial
hydration (`_hydrateInto`) keeps its root scoping, so ids from a partial never
match elements outside it.

**FR2 Same behaviour.** Mismatch warnings, reactive props and every existing
hydration test behave exactly as before.

**FR3 Linear cost.** In the `self` suite, hydrating 1000 rows costs no more than
15x hydrating 100 rows on the same machine.

## Testing

- Core unit test counting subtree searches during hydration of 10 and 1000
  bindings: the count is the same.
- All existing hydration tests, core and CLI suites, every e2e config.
- `bun run bench self` before and after, both outputs in the solution note.

## Out of scope

- Other hydration costs the benchmark may reveal once this one is gone; each
  gets its own finding.
