# PRD - PRD-91: Effects that re-run do not pile up

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** PRD-86 (touches the same notification code; rebase on it)
**Approved:** 2026-10-11

## Overview

A reactive read only ever adds its effect to the source's subscriber set
(`packages/core/src/reactivity/state.ts:67`, and the same in `compute`), and
nothing removes the old one when the effect re-runs. Each re-run of a scoped
effect creates a new closure, so `state.effects` and `compute.effects` grow with
every update that re-runs a binding. Found by the PRD-86 review: every write gets
slower as writes accumulate, on the base commit and after PRD-86 alike, and the
old closures stay reachable.

A long-lived page (a dashboard, a chat) therefore leaks memory and slows down for
as long as it is open.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Fix | An effect records the sources it read; before it re-runs, it removes itself from them, so each source holds only live effects. The implementer proposes the exact structure; the reviewer judges | Weak references (non-deterministic, still grows until GC) |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1 Bounded subscribers.** After N updates to a state that one binding reads,
the state's effect set holds one effect for that binding, not N. Same for
`compute` and `store` paths.

**FR2 Dynamic dependencies.** An effect that stops reading a source (a branch
switched off) is removed from that source after its next run.

**FR3 Same behaviour.** Batch deduplication, the stable `notify` reference rule
and every existing reactivity test hold. Per-write cost is flat as writes
accumulate.

## Testing

- Core unit tests: subscriber count after 10k updates is constant; a branch that
  stops reading a source unsubscribes; retained closures are collected
  (`WeakRef` plus `Bun.gc`); per-write time does not grow across 100k writes.
- PRD-79's `self` suite before and after.
- Core and CLI suites, every e2e config.

## Out of scope

- An `onCleanup` API for user code.
