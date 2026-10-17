# PRD - PRD-118: A branch swapped in at hydration renders its children; mismatch warnings say where and why

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** PRD-117 (branch swap at hydration, ignored server writes)
**Approved:** 2026-10-17 (PM, on the user's delegation; found by the user in `apps/sample`)

## Overview

PRD-117 made hydration swap in the browser's branch when a `<Show>`, `<Switch>` or conditional differs
from the server. In `apps/sample/routes/auth/_layout.tsx` the layout writes a module store during render
(ignored on the server), so the server sends the `Show` empty and the browser's branch is swapped in.
The swapped branch renders the layout's markup but not `{children}`: the page ("Login page") is
missing on first load. During hydration the children were built in adopt mode against server DOM that
did not exist, and the swap reuses that empty result instead of rendering it fresh. Client navigation
is not affected.

The warning also says only `(<Show> cf0): server: false, browser: true`, which does not tell the
developer where or why.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Swapped branch content | Everything inside a branch swapped in at hydration (children, nested Outlets and their pages, components) is rendered fresh in client mode, with its events and effects | Reuse what hydration built |
| Warning | Names the control-flow kind, the source file, line and `when`/`case` expression (compiler-recorded location), both values, and, when a server write was ignored during the same request, that write's file and line as the likely cause, plus a one-line fix | Keep the id |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** A layout whose `<Show>` is false on the server and true in the browser shows the page content
(`{children}`) after hydration, with working events, in dev and start.
**FR2** The same for `<Switch>`/conditional branches and for a nested layout's Outlet inside the branch.
**FR3** The mismatch warning names file, line and expression, both values, and the ignored server write
when there was one.

## Testing

- Core unit tests: swap renders children and a nested Outlet; events work in the swapped branch.
- e2e (root and production): a fixture layout that writes module state in render (as the user's app
  does) shows its page content on first load; the console warning contains the file and line.
