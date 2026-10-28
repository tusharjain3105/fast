# PRD - PRD-101: Dynamic builds its children only for the per-request render

**Type:** bug fix
**Services:** `@fast/compiler`, `@fast/core`
**Depends on:** nothing
**Approved:** 2026-10-11 (PM, on the user's delegation; found while comparing async features)

## Overview

`<Dynamic fallback>` (`packages/core/src/dom/dynamic.ts:44`) renders its fallback in the PPR shell and
its children per request. The compiler does not thunk its children (it thunks only `<Show>`,
`<Match>` and, since PRD-95, `<ErrorBoundary>`), so during the shell prerender the children are built
and thrown away: wasted work, and a hole that reads request-only data (cookies, the user) runs at
build time.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Fix | The compiler thunks `<Dynamic>` children (and an element `fallback`), as for `<ErrorBoundary>`; `Dynamic` builds children only outside shell mode | Leave it, document |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** In PPR shell mode a `<Dynamic>`'s children are never called; in the holes render and in normal
SSR and client render they are.

## Testing

- Compiler test for the thunk; core test that a child component's body does not run in shell mode;
  the PPR unit suites in packages/cli/tests/render-modes.test.ts still pass; a browser PPR e2e is added as a follow-up.
