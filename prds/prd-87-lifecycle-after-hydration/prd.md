# PRD - PRD-87: Lifecycle hooks fire for server-rendered content and For rows

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** nothing (PRD-84 task 3 changes `For`'s row tracking; rebase on it if it has merged)
**Approved:** 2026-10-11

## Overview

`onMount` and `onUnmount` (lifecycle handlers stored by `registerLifecycle`,
`packages/core/src/dom/events.ts:118`) do not fire in two places:

- **After hydration.** `hydrateApp` and `attachCollectedBindings` store the
  handlers but never call `fireMountLifecycles`. The layout outlet returns
  before firing mount while hydrating (`dom/layout-outlet.ts:303`). The only
  callers are client-side inserts (`layout-outlet.ts:313`, `control-flow.ts:117`).
  The docs promise otherwise: `docs/rendering/modes-and-hydration.mdx:64` says
  `onMount` "runs after hydration". On the website the Ctrl+K, Escape and arrow
  key handlers are attached in `onMount`, so they never exist on first load
  (found while fixing PRD-40's search); `pages/sse/index.tsx` and
  `docs/index.tsx` hit the same gap.
- **Removed `For` rows.** `For` never calls `fireUnmountLifecycles` for rows it
  removes, so a row's `onUnmount` never runs and anything it set up leaks (found
  in the PRD-84 task 3 review; also true before PRD-84).

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Order after hydration | `onMount` fires once per element, innermost first, after every event binding and reactive prop is attached, for full-page hydration and nav partials (after the partial is inserted) | Outermost first; before bindings |
| For rows | Removing a row fires `onUnmount` for every element in the row (all row kinds), once; rows created on the client fire `onMount` once | |
| Off switch | None: a bug fix that makes the documented behaviour true | |

## Functional requirements

**FR1 Mount after hydration.** Every `onMount` handler registered during
hydration fires exactly once, innermost first, after bindings are attached.
Nav-partial hydration fires them after the partial is in the document. A
handler that throws is reported and does not stop the others.

**FR2 Unmount for For rows.** A row removed by `For` (any row kind: element,
fragment, `Show`-root, nested `For`) fires `onUnmount` once for each element in
it. Rows created later fire `onMount` once.

**FR3 No double firing.** An element mounted on the client and then hydrated,
moved within a `For`, or kept across a layout navigation does not fire `onMount`
again.

## Testing

- Core unit tests: hydrate a tree with nested `onMount` handlers and assert
  order and count; a nav partial; a throwing handler; `For` row removal for each
  row kind fires `onUnmount`; moves and keeps do not re-fire.
- Website: the PRD-40 search spec passes all 8 (Ctrl+K, Cmd+K, Escape, arrows).
- Core and CLI suites, every e2e config.

## Out of scope

- An `onCleanup` or disposal system for reactive scopes.
