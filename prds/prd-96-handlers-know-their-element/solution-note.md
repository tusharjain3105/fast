# PRD-96 solution note

Done: merged as `78f5187` (commits `50ee0f7`, `54c58f4`, `c387b5c`).

## What shipped

- Every event handler, delegated, non-bubbling and all nine synthetic events, runs with `this` set
  to its element and gets the element as its last argument: `(event, el)`, `(value, el)`,
  `(entry, el)`. During a delegated handler `event.currentTarget` reads as the element and is
  restored afterwards. JSX types declare `this` and `el` per tag (method-style, like React).
- Delegated events bubble through every matching handler, innermost first, until
  `stopPropagation()`, `stopImmediatePropagation()` or `cancelBubble`. A throwing handler is
  reported with `reportError` and the outer handlers still run.
- `onDebouncedClick` now works after hydration (`attachEvent` had no case for it).
- Docs: `docs/events/events.mdx` and the website docs show both forms and bubbling; the
  `onDebouncedChange` example now reads the value it receives.

## What running it found

- Before this, nested `onClick` handlers ran only the innermost one. The website search modal was
  the one real nesting; it behaves the same.
- The tuple form `[fn, 500]` and `onDebouncedChange:500` are lost at hydration because the compiler
  wraps them in an IIFE, and hydration hard-codes 300 ms (logged).
- happy-dom has no `cancelBubble` setter and keeps `MutationObserver` callbacks only by `WeakRef`;
  both shaped the tests.
