# PRD - PRD-123: `state()` tracks changes inside its object

**Type:** reactivity
**Services:** `@fast/core`, `@fast/compiler` if needed
**Depends on:** PRD-117 (server constants)
**Approved:** 2026-10-18 (user: option a, "together"; deep proxy was the recommended option)

## Overview

`store()` is deep: `auth.user.name = "x"` updates the page. `state()` is shallow: for
`const s = state({ user: { name: "a" } })`, `s.value.user.name = "b"` changes the object but notifies
nobody, so the page keeps showing "a" with no warning. The user hit this in `apps/sample`
("someState.value.xyz looses reactiveness").

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Model | When a `state()` holds a plain object or array, `.value` returns a deep reactive proxy, built on the same machinery as `store()` (path-level tracking, lazy proxies, WeakMap identity, array length edge case) | Dev warning only; docs only |
| What stays raw | Primitives, class instances, Date, Map, Set, DOM nodes and other non-plain objects are not proxied (same rule as `store()`) | |
| Whole-value writes | `s.value = next` behaves as today: `Object.is` check, everyone reading `s.value` is notified | |
| Readers | A reader of `s.value.user.name` re-runs on a write to that path or on a whole-value write; a reader of `s.value` alone re-runs only on a whole-value write | Every nested write notifies `s.value` readers |
| Server | PRD-117 applies: nested writes are ignored on the server, with the same dev warning | |
| Identity | `s.value === s.value`; `s.peek()`/raw access returns the raw object (add `peek` only if it does not exist; reuse the store's raw accessor if one exists) | |
| Off switch | `state(initial, { shallow: true })`, mirroring `store()` | Global config |

## Functional requirements

**FR1** `s.value.a.b = 1`, `s.value.list.push(x)`, `delete s.value.a` update every reader of that path,
in effects, `compute()` and JSX.
**FR2** Whole-value writes, `Object.is` skips and batching behave as before.
**FR3** `{ shallow: true }` restores today's behavior exactly.
**FR4** On the server nested writes are ignored and warned like store writes (PRD-117).
**FR5** No measurable regression for primitive `state()` (bench a primitive set/get loop before and after).

## Testing

- Core unit tests mirroring store.test.ts cases for state, plus shallow and SSR tests.
- e2e: a page that mutates `s.value.user.name` in an event handler and shows the update.
