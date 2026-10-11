# PRD - PRD-96: Event handlers know their element

**Type:** feature (task 1) and bug fix (task 2)
**Services:** `@fast/core`, `@fast/compiler` (JSX types), docs
**Depends on:** nothing
**Approved:** 2026-10-11 (requested by the user: "add `this`" to synthetic events; details decided by the PM on the user's delegation)

## Overview

The user asked that `onClickOutside` and the other synthetic events give the handler its own
element. Every handler, normal or synthetic, is called as a plain `handler(event)`:

- Synthetic events (`packages/core/src/dom/synthetic-events.ts`) pass the event, a value string or
  an entry, so a handler cannot reach the element it is on without a ref. For `onClickOutside` the
  event's target is the outside element.
- Delegated normal events (`packages/core/src/dom/events.ts:59-73`) run from one document listener,
  so `event.currentTarget` is `document`, not the element, and `this` is undefined.
- The delegated dispatcher stops at the first element with a handler (`break` at `events.ts:69`), so
  when two nested elements both have `onClick`, only the inner one runs. Native DOM and React both
  bubble to the outer handler unless `stopPropagation()` is called.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| `this` | Every handler, normal and synthetic, is called with `this` set to the element it is declared on, as native listeners are | Leave `this` undefined |
| Arrow functions | The element is also passed as the last argument: `(event, el)`, `(value, el)`, `(entry, el)` | `this` only (arrows, the common case in Fast, would get nothing) |
| `currentTarget` | During a delegated handler, `event.currentTarget` reads as the element | Leave it as `document` |
| Bubbling | Delegated dispatch runs every matching handler from the innermost outward, and stops when a handler calls `stopPropagation()` or `stopImmediatePropagation()` | Keep first match only |
| Types | JSX handler props type `this` and the element argument per element type | Untyped |
| Off switch | None: handlers that ignore the new argument and `this` behave as before; bubbling now matches the DOM | |

## Functional requirements

**FR1 `this` and the element argument.** For every event prop (delegated, non-bubbling direct, and
all synthetic events), `this` is the element and the element is the last argument.

**FR2 `currentTarget`.** Inside a delegated handler, `event.currentTarget === el`.

**FR3 Bubbling.** Nested elements with handlers for the same event all run, innermost first;
`stopPropagation()` stops the outer ones.

**FR4 Types and docs.** JSX types expose `this` and the element argument; `docs/events/events.mdx`
and the website docs show both forms.

## Testing

- Core tests for each event kind: `this`, the element argument, `currentTarget`; nested handlers
  bubble; `stopPropagation()` stops them.
- A type test that `this` and `el` are typed for a `div` and an `input`.
- e2e in the fixture app: `onClickOutside` closes a menu through `el`; nested `onClick` both fire.
