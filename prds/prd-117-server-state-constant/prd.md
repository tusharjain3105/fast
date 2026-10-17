# PRD - PRD-117: On the server, state and store are constants; reactivity is browser-only

**Type:** feature, breaking on the server (pre-1.0)
**Services:** `@fast/core`, `@fast/cli`, docs
**Depends on:** PRD-116 (shared-state warning), the server-state guide (`c129ee2`) and its skipped tests
**Approved:** 2026-10-17 (user's model: "state and store should be constants on server and reactive on
browser only"; write behaviour (a) ignore plus a dev warning, as recommended)

## Overview

A `state()`, `store()` or `compute()` made at module level is one object per server process. Writing it
during a render, a loader, an API handler or `rpc()` leaks one visitor's value into another's page; a
module-level `compute()` keeps its first server value forever; a module-level `query()` in `fast start`
runs once at startup; an ISR page caches leaked values; and the browser starts from a different value
than the server rendered, so text flickers and a wrong `<Show>` branch survives hydration. The
server-state guide pinned each of these with tests. Avoiding them today takes four patterns and a
warning.

The fix is a simpler model. On the server, `state()` and `store()` hold their initial value and ignore
writes; nothing can leak, and the browser starts from the same values, so hydration always matches.
Per-request output comes from the request: `url`, loader data, `query()`, props. Reactivity is the
browser's job.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Server writes to `state()`/`store()` (any scope: module or component, render, loader, handler, rpc, socket) | Ignored: the value stays the declared initial value. `fast dev` warns once per write site with the file and line and the fix; production ignores silently | Request-scoped copies with a `shared()` opt-in (user preferred constants); throw |
| `compute()` on the server | No cache across requests: evaluated fresh within each render (memo per render at most), so `compute(() => url.pathname ...)` at module level is correct per request | |
| Module-level `query()` in `fast start` | Runs per request, like in dev (it is data fetching, not state) | |
| Browser | Unchanged: full reactivity | |
| Hydration | Server and browser start from the same initial values. A control-flow branch that still differs (e.g. from `Date`, `Math.random`) is corrected at hydration and `fast dev` warns naming both values | Keep the server branch |
| Caching | A cached render reads only constants and request inputs, so leaked state cannot be cached; PRD-105 tracking covers request inputs | |
| PRD-116 warning | Replaced by the server-write warning above (covers every scope, not only module-level during render) | |
| Server-only shared data (rate limits, presence, caches) | Plain JS (`Map`, variables) or an external store (Redis/KV); documented | `shared()` |
| Speed | Reads unchanged; server writes become a cheap no-op. The SSR bench route must not get slower | |
| Off switch | `server: { constantState: false }` restores today's process-wide mutable server state (with the PRD-116 warning) | None |

## Functional requirements

**FR1** On the server, writes to any `state()`/`store()` (including nested store members and array
mutations) leave the initial value; reads return it; no request can observe another's write.
**FR2** `fast dev` prints one warning per write site naming the file and line, saying the write is
ignored on the server and pointing to `url`, loader data, `query()` or a browser-side write.
**FR3** A module-level `compute()` over `url` is correct per request under concurrency; a module-level
`query()` in `fast start` runs per request.
**FR4** Hydration matches by construction; a remaining control-flow mismatch is corrected with a dev
warning. The guide's skipped and fixme tests pass, flipped where they pinned the old leaking behaviour.
**FR5** Docs: the server-state guide, `state`, `store`, `compute`, `query` pages describe the model
("constants on the server, reactive in the browser"), the warning, where server-only shared data goes,
and the off switch. The SSR bench route is not slower.

## Testing

- Core unit tests: server writes ignored in every scope (render, loader, handler, rpc, socket, module
  init), nested store and array writes, concurrency, dev warning once per site, off switch.
- Compute per request under concurrent `AsyncLocalStorage` scopes; module-level `query()` in start.
- e2e (root and production): the user's auth case (page writes `authStore.mode`, layout reads it) shows
  the initial value on the server with a dev warning, and the url-derived version has no wrong frame
  (frame recorder); a `<Show>` mismatch is corrected.
- Bench: the `ssr` server route before and after, interleaved, same machine.
