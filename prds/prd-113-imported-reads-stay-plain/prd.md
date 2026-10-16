# PRD - PRD-113: Imported reads that are not reactive stay plain values

**Type:** bug fix (follow-up to PRD-112)
**Services:** `@fast/compiler`, `@fast/core`
**Depends on:** PRD-112
**Approved:** 2026-10-16 (user chose to fix this before prefetching; design by the PM on the delegation)

## Overview

PRD-112 made JSX reads of imported values reactive by wrapping them in `compute()`, the way local store
reads are wrapped. On a component prop that changes what the component receives: `<List items={config.items}>`
with a plain imported constant now passes a Computed, so `props.items.map(...)` inside `List` breaks, and
identity, `===` and `typeof` change. Before PRD-112 it was a plain array. Native elements are not affected
(`h()` unwraps), and no code in the repo hits it yet, but any app passing an imported constant to a
component would. Every static imported read in JSX also became a reactive region with comment markers
and a compute that never re-runs.

The compiler cannot tell a store from a constant across modules; the runtime can, after one read.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| How | Imported-root reads compile to a runtime helper that runs the read once with tracking: if it read no reactive source, it returns the plain value (no compute, no markers); if it did, it returns the Computed, exactly as today | Leave imported reads unwrapped on component tags (store reads to components lose reactivity); give components prop getters (changes the component props model, needs a design) |
| Where | Every position PRD-112 wraps: children, attributes, component props | Component props only |
| Local reads | Unchanged | |
| Hydration | Server and client must make the same choice for the same read, so marker ids stay aligned: the choice depends only on whether a reactive source was read, which is the same on both | |
| A read that is plain at first render but reactive later (a getter that reads a store on another branch, a store created after render) | Stays plain for that render; documented as a limitation. Write `compute()` by hand for such a value | Re-check on every render (cost on every read) |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** An imported plain constant passed to a component prop arrives as the same value (`===` the export),
so `.map`, calls and `typeof` work.
**FR2** An imported store member, `state()` or `compute()` read still updates, as PRD-112 FR4, on native
elements and through component props.
**FR3** A non-reactive imported read emits no reactive markers in SSR output, and hydration stays aligned.

## Testing

- Core unit tests for the helper: constant returns the raw value, a store read returns a Computed.
- Compiler test: imported reads compile to the helper; local reads byte-identical.
- e2e (root and production): a component receiving an imported constant array renders it with `.map`;
  the `shared-store` specs still pass; a page mixing both hydrates and updates.
