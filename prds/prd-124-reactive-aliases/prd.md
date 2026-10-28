# PRD - PRD-124: A `const` taken from a store stays reactive

**Type:** reactivity
**Services:** `@fast/compiler`
**Depends on:** PRD-112, PRD-113, PRD-114 (imported reads, optional chains)
**Approved:** 2026-10-18 (user: option a, "together")

## Overview

Components run once. `const link = authStore.preset.link` reads the value at that moment, so
`<a href={link}>` never updates when `authStore.preset` changes. The user asked for "link =
authStore.preset.link then link should still be reactive".

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Mechanism | The compiler treats a `const` in a component body whose initializer is a member read rooted in a reactive (`store()`, `state().value`, `compute().value`, the same roots PRD-112 to 114 recognize, local or imported, optional chains included) as an alias: every later read of that name compiles to the original expression, so JSX and effects stay reactive | A runtime getter object; docs only |
| Scope | Only `const` with a plain member-chain initializer (`a.b.c`, `a?.b`, `a.b[k]` with a const `k`). Destructuring `const { link } = authStore.preset` is included if it fits the same rewrite cleanly, else listed as a follow-up. Function calls, arithmetic, `let` and module-level consts are not aliased | Every expression |
| Writes | Assigning to an alias is a compile error in dev with a message pointing at the store path (it is a `const` already; keep TypeScript's error) | |
| Off switch | `snapshot(() => expr)`: a new `@fast/core` function that runs `expr` without tracking and returns its value; the compiler never aliases a `snapshot(...)` initializer. `let` also stays a snapshot. (user, 2026-10-18: a function, named `snapshot`) | Global flag; `$` opt-in prefix |
| Server | No change: reads on the server return the constant value (PRD-117) | |

## Functional requirements

**FR1** `const link = authStore.preset.link; <a href={link}>` updates when `authStore.preset` or `.link`
changes, for imported and local stores and `state().value` chains.
**FR2** Event handlers and effects that read `link` see the current value.
**FR3** `snapshot(() => ...)` and `let` initializers stay snapshots; `snapshot` also works in effects and `compute()` (reads inside it subscribe nothing).
**FR4** Non-reactive roots and non-member initializers compile exactly as before (golden output unchanged).

## Testing

- Compiler unit tests for each form and the non-aliased cases.
- Core/e2e: a component with an alias that updates on store change.
- Docs: the reactivity page gains a short "aliases" section.
