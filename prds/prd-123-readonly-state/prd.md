# PRD - PRD-123: `state()` values are read-only; mutate with `store()`

**Type:** reactivity, types
**Services:** `@fast/core`
**Depends on:** PRD-117 (server constants)
**Approved:** 2026-10-18 (user: "b, for mutation use store")

## Overview

`store()` tracks writes inside its object; `state()` tracks only replacing `.value`. For
`const s = state({ user: { name: "a" } })`, `s.value.user.name = "b"` changes the object but notifies
nobody, so the page keeps showing "a" with no error. The user hit this in `apps/sample`.

The two primitives get distinct jobs: `state()` holds a value you replace; `store()` holds an object you
edit in place. The editor enforces it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Model | `state()` values are immutable by contract. Change one with `s.value = { ...s.value, name: "b" }`; edit in place with `store()` | Deep proxy for `state()` (built partly, dropped); dev-mode deep freeze |
| Enforcement | Types only: `State<T>.value` and `peek()` return `DeepReadonly<T>` (readonly properties, `ReadonlyArray`, readonly Map/Set views; functions, Date and class instances left as they are). No runtime change, no freeze, the user's objects are never touched | Dev freeze (user chose types only) |
| Writing `.value` | The setter still takes `T`, so `s.value = next` accepts a mutable object | |
| Off switch | `state<T>(initial, { readonly: false })` types `.value` as `T` (overload); casting also works | Global flag |
| Fast internals | `form()`, `query()` and other internals built on `state()` keep working; use the off switch internally where they intentionally hold mutable values | |
| Docs | The `state()` page says: values are read-only, replace them or use `store()`; a "state or store" table | |

## Functional requirements

**FR1** `s.value.user.name = "b"`, `s.value.list.push(x)` and `delete s.value.a` are TypeScript errors.
**FR2** `s.value = { ...s.value, a: 1 }` and reading every nested value type-check as before.
**FR3** `state(x, { readonly: false })` types `.value` as mutable.
**FR4** No runtime change: identical output and benchmarks (types only).
**FR5** Every in-repo app, starter, template, doc example and test that mutated a `state()` value is
rewritten to replace it or use `store()` (not `apps/sample`, which is the user's; list what the user
would need to change there in the solution note).

## Testing

- Type tests run by `bun run check` (`@ts-expect-error` on each mutation form; positive cases compile).
- `bun run check` over apps, starters and create-fast templates (and e2e fixture typecheck if it exists).
