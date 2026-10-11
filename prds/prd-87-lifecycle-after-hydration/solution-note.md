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
