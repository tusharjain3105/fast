# PRD - PRD-116: Warn when module-level state is written during a server render

**Type:** feature (dev diagnostic, with an off switch)
**Services:** `@fast/core`, `@fast/cli`, docs
**Depends on:** nothing
**Approved:** 2026-10-17 (PM, on the user's delegation; found in the user's `apps/sample` auth pages)

## Overview

A `state()` or `store()` created at module scope (in `stores/`, or at the top of any module) is one
object per server process. On the server it is shared by every request. `apps/sample/routes/auth/login.tsx`
does `authMode.value = "login"` inside the page component: on the server that write leaks into every
other visitor's render that reads `authMode`, and the order of concurrent requests decides what each
one sees. With user data (a session, a cart) this is a data leak between users. Nothing in Fast says so.

Writing module-level state from the browser is fine (one user per page), and reading it on the server
is fine when it holds constants or defaults. The hazard is a write during a server render.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| What is detected | A write (`.value =`, store member set, `.set()`) during a server render to a `state()`/`store()` that was created outside any render (module scope) | Every module-level state on the server |
| Where | `fast dev` only: a warning once per signal per process, naming the file and line of the write and of the `state()`/`store()` call, with a link to the docs page | Also in production (costs a check on every write) |
| Production | No check; zero cost on the write path | |
| Throw instead of warn | No: warn. A later PRD may make it an error once the per-request alternatives are documented and used | Throw in dev |
| Off switch | `fast.config.ts` `dev: { warnSharedState: false }` | None |
| What to do instead (docs) | Derive from the URL (`compute(() => url.pathname ...)`), read loader data, create the state inside the component (per render), or keep module state client-only (write it in an event handler or `onMount`) | |

## Functional requirements

**FR1** In `fast dev`, a write during SSR to a module-level `state()` or `store()` prints one warning
per signal with both locations and the docs link; the page still renders.
**FR2** No warning for: state created inside a component, writes in the browser, writes outside a
render on the server (a module initialiser, an API handler's own module state is out of scope).
**FR3** `dev: { warnSharedState: false }` silences it; `fast start` never checks.
**FR4** A docs page `docs/reactivity/server-and-shared-state.mdx` explains the hazard and the four
alternatives, using the auth-mode example; `state.mdx` and `store.mdx` link to it.

## Testing

- Core unit tests: module-level state written during an SSR render warns once; component-local state
  does not; client writes do not; the off switch silences it.
- CLI or e2e test: a fixture page that writes module state during render logs the warning in dev.
- A micro-benchmark or test that the production write path has no added check.
