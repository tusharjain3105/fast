# PRD - PRD-137: `batch()` settles every signal before anyone is notified

**Type:** bug fix
**Services:** `@fast/core` (reactivity)
**Depends on:** none
**Approved:** 2026-10-20 (user: "a separate small PRD", PRD-135 review). Approach below is *Proposed, pending approval*.

## Overview

`batch()` defers notifications, then flushes them one at a time (`packages/core/src/reactivity/batch.ts`,
`pendingNotifications`). The first notification runs its effects and compute subscribers before the
second signal's dependents are marked stale, so a reader of signal A can see a compute over signal B
that has not caught up. PRD-135 hit this: after a `searchParam()` write, a link to another page could
render blank, because the Outlet's route-key reader read a stale `url.pathname`. PRD-135 fixed it
locally by ordering the writes in `url.ts`; any other code that writes two related signals in one
`batch()` can still see it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Fix | *Proposed:* the batch flush runs inside `runPropagation`, so every pending notification marks its dependents stale first and compute subscriber flushes run once after the whole batch | Leave it; order writes by hand at each call site |
| `url.ts` reorder from PRD-135 | *Proposed:* keep it; it is correct either way and its tests then guard the general fix | Revert it once batch is fixed |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** Inside `batch()`, a subscriber or effect triggered by one written signal reads every other signal written in the same batch, and every compute over them, at their new values.
**FR2** No existing test regresses, the diamond-glitch tests still pass, and a write inside a subscriber during the flush still works.

## Testing

- Unit: two states written in one `batch()`, a compute over the second, an effect on the first that reads the compute: sees the new value. Same with `store()` paths.
- The PRD-135 regression test (route-key reader after a `searchParam()` write and a navigation) passes with the `url.ts` reorder reverted locally.
- `bun run test`, `bun run check`, `bun run test:e2e`; one benchmark run of the `self` suite to confirm no slowdown.
