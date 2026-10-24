# PRD-87 solution note

Task 1 is done (merged as `73bff86`, commits `f82396a`, `9aa9fac`); task 2 (For row
unmount) is next.

## What shipped (task 1)

- `hydrateApp` fires `onMount` handlers last, after bindings attach, innermost
  first; `_hydrateInto` takes an `insert` callback and fires them once the partial
  is in the document. The server-nav fallback to a client render now goes through
  the outlet's `mount()`, so it fires `onMount` too.
- `fireMountLifecycles` keeps a `WeakSet` of mounted elements (cleared on
  unmount, so a reinserted node mounts again) and runs each handler in a
  try/catch, reporting throws with `console.error`.

## What running it found

- The docs promised `onMount` "runs after hydration" and nothing called it; the
  website's Ctrl+K, Escape and arrow handlers never existed on first load.
- An earlier sibling's `onMount` can hide a later sibling's `Show` branch during
  the same pass, firing that branch's `onUnmount` and then `onMount` on a detached
  node, because the queue is collected before handlers run. Task 2 skips elements
  unmounted during the pass.

## Task 2 (2026-10-24)

### What shipped

- `For` fires `onUnmount` for every element of a removed row, once, on every removal path (list update, server rows beyond the client's items, stale server rows rebuilt after hydration), through one function, `removeRow()` in `packages/core/src/dom/control-flow.ts`, which PRD-141's cleanup scopes hook into. New rows fire `onMount` once, only when the list is in the document. Reorder fires nothing.
- `onMount` fires only in the document: `Show` mounts a branch only when it is connected; a detached `Show` (its first branch, built into the fragment it returns) mounts with whatever inserts it: `mountApp`, `Switch`, `For`, `Outlet`, hydration.
- `mountApp` mounts what it appends. `Switch` mounts the case it swaps in once connected, and now fires `onUnmount` for the case it removes (it never did), innermost first, once, hydrated `Switch on`/`Match is` included.
- `events.ts`: a mount pass skips elements an earlier handler in the same pass unmounted.
- Tests: `packages/core/tests/dom/for-lifecycle.test.ts` (element, fragment, Show-root, nested and unkeyed rows, client and hydrated; Show and Switch mounting and unmounting, every onMount asserting the element is connected).

### Decided

- A hand-written `container.appendChild(Show(...))` outside Fast's insertion points does not fire `onMount` (PM, 2026-10-24, on review): mounting in the document needs an inserter that knows. Docs to say so.
- `onUnmount` is not gated on a prior `onMount`, so cleanups never get skipped.
- Two `Show` tests in `control-flow.test.ts` now attach their container to the document.

### What running it found

- First fix regressed `Show` first-branch `onMount` outside the Outlet; the second mounted while detached. Both caught by review; the final rule (mount only when connected, inserters mount the rest) is the simplest of the three.
- `For` renders every item on each update to learn its key and discards copies of rows it already shows; those copies and removed nested rows stay subscribed to their signals until PRD-141 adds cleanup scopes.
- Stale server rows bind handlers with the client item, so one extra mount and unmount happen; balanced, tested.

### Counts

- `bun run test`: 3914 pass, 15 skip, 0 fail. `bun run check`: clean. `CI=1 bun run test:e2e`: 214, 22, 75, 32 passed.
