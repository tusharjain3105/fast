# PRD - PRD-84: Server rendering evaluates each reactive child once

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** nothing
**Approved:** 2026-10-11

## Overview

A reactive child is evaluated twice during server rendering, so the event ids
the server writes do not match the ones the browser expects, and handlers
attach to the wrong elements after hydration.

- `peek()` on a stale `compute` (`packages/core/src/reactivity/compute.ts:150`)
  runs the getter but does not cache the result.
- `flattenReactive` (`packages/core/src/dom/h.ts:108`) calls `peek()` through
  `peekValue`, and the render then reads `.value`, which runs the getter again.
- Each run allocates `data-fast-ev` ids. A minimal repro (a `compute` returning
  two `<li onClick>`) logs "getter runs during SSR: 2" and emits `e2`, `e3`
  where hydration expects `e0`, `e1`.
- On the website, the search modal's 8 result links consume e19 to e26 on the
  throwaway run, so the overlay and dialog ids the browser looks up point at
  result links, and the modal never opens (found while fixing PRD-40's search).
- Separate cause, found by task 2 (FR4): the "list rendered twice" bug seen with `For` over a
  `query` in apps/blog (the author's `/drafts` page showed a draft twice while
  the server still rendered drafts).

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Where to fix | In core. The implementer proposes one of: `peek()` caches the value it computes, or `flattenReactive` and the SSR child path read the value once; the reviewer judges against the tests | A website workaround with `For` (leaves every other app broken) |
| peek() caching (2026-10-11) | Shipped: a stale compute's `peek()` evaluates and caches. Trade-off accepted: a compute that is only ever peeked stays subscribed to its dependencies, the same rule `.value` has | Cache only during SSR (the client would run getters twice through `flattenReactive`) |
| For row boundaries (2026-10-11) | The server writes a boundary comment at each row's start inside `For`, carrying the next event id and other hydration counters; the client hydrates by row and advances its counters past rows it does not render | Remove leftovers only for single-element rows; clear and re-render |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1 One evaluation.** During server rendering, in both string mode and DOM
mode, every reactive child's getter runs exactly once per render.

**FR2 Matching ids.** Event ids written by the server for content inside a
reactive child are the ids hydration assigns, so a handler inside a reactive
list attaches to its own element.

**FR3 No behaviour change elsewhere.** `peek()` still does not subscribe the
caller; a compute evaluated during SSR still re-tracks its dependencies when
subscribed on the client (the comment in `subscribe`).

**FR4 For keeps no leftover rows.** When the client has fewer items at
hydration than the server rendered, `For` removes or reuses the extra server rows
(whole rows, including fragment and `Show`-root rows) between its markers, so a list that starts empty and then fetches is not shown
twice. Task 2 found this is a separate cause from FR1 (added 2026-10-11).

**FR5 Ids after a For.** When the client renders fewer rows than the server,
event ids and control-flow ids for everything after the `For` still match the
server's, so later handlers and `Show`s keep working (found by the task 3
review; also broken before PRD-84).

## Testing

- Core unit tests: getter run count in SSR string mode and DOM mode; event ids
  contiguous from `e0`; hydration of a server-rendered reactive list with
  handlers, clicking each item runs its own handler.
- The full core and CLI suites, and every e2e config.
- The website search spec (`apps/website/e2e/search.spec.ts`, in the PRD-40
  worktree) passes once the app-side `onActivate` is replaced.

## Out of scope

- The website's `onActivate` handlers (PRD-40).
- The PRD-74 dev-server 404 for `@fast/compiler` (PRD-74).
