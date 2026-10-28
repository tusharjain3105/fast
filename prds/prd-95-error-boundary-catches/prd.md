# PRD - PRD-95: ErrorBoundary catches errors from its subtree

**Type:** bug fix (task 1) and feature (task 2)
**Services:** `@fast/compiler`, `@fast/core`, docs
**Depends on:** nothing
**Approved:** 2026-10-11 (PM, on the user's delegation; reported by the user)

## Overview

The user's `<ErrorBoundary fallback={...}><RiskyWidget /></ErrorBoundary>` caught neither a throw
during the widget's render nor a throw from a `compute` after a click.

- **Bug:** `ErrorBoundary` (`packages/core/src/dom/control-flow.ts:711`) catches only when it builds
  its children itself, and its comment says the compiler wraps JSX children in a thunk. The compiler
  does that only for `<Show>` and `<Match>` (`packages/compiler/src/index.ts:1069-1100`). So a
  JSX child component runs as an argument before `ErrorBoundary` is called, and its throw escapes.
  A boundary written in JSX catches nothing today.
- **Limit:** a boundary catches only the first synchronous build
  (`docs/components/error-boundary.mdx:37-39`). Fast components run once, so an error from a
  `compute` or effect re-running later surfaces from whatever triggered it, and the UI never shows
  the fallback.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Children | The compiler wraps `<ErrorBoundary>` children and `fallback` in thunks, like `<Show>` | Ask users to write `{() => <X />}` |
| Errors after mount | A boundary also catches errors thrown by computes and effects created inside its subtree, and swaps to the fallback (Solid's model). Event handlers, timers and promises stay out of scope, as in React | Keep first-build only (today's docs) |
| Reset | `fallback(err, reset)`: `reset()` rebuilds the children | No reset |
| Off switch | None for the bug; the subtree catching is the boundary's job, and an app opts in by placing one | |

## Functional requirements

**FR1 JSX children are caught.** A component inside `<ErrorBoundary>` that throws during its build
renders the fallback, in client render, hydration and SSR.

**FR2 Later errors in the subtree are caught.** A `compute` or effect created inside the boundary's
subtree that throws when it re-runs replaces the subtree with the fallback once, and the error is not
rethrown to the trigger. Nested boundaries catch innermost first.

**FR3 Reset.** `fallback(err, reset)` gets a `reset` that rebuilds the children.

**FR4 Docs.** `docs/components/error-boundary.mdx` and the website docs describe what is caught and
what is not.

## Testing

- Compiler tests: `<ErrorBoundary>` children and `fallback` become thunks.
- Core tests with real compiled JSX: build throw caught in client, hydration and SSR; a compute throw
  after a state change shows the fallback; nested boundaries; reset; a handler throw is not caught.
- e2e in the fixture app with the user's widget.
