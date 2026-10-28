# PRD - PRD-104: fast start renders with the Fast compiler

**Type:** bug fix
**Services:** `@fast/cli`
**Depends on:** nothing. PRD-92 (a production server entry with no dev code) builds on it later.
**Approved:** 2026-10-11 (PM, on the user's delegation; found by the PPR production e2e)

## Overview

In production, `fast start` imports `.fast/dist/manifest.ts` (`packages/cli/src/index.ts` ~710),
which imports the route source files directly, and loads route modules through the manifest
(~1368-1374). The plugin that runs the Fast compiler on the server (`ensureSsrPlugin`) is registered
only when `isDev` (~1370, ~2152). So production server rendering uses Bun's plain JSX transform and
skips every Fast compiler transform: `<Show>`, `<Match>`, `<ErrorBoundary>` and `<Dynamic>` child
thunks, compute wrapping of reactive expressions, and the markers hydration relies on. Dev and
production render differently. Evidence: in the built app a `<Dynamic>` hole's body ran during the
PPR shell (stack from `PprPage` through `_hSSR`), and the holes HTML lacked `<!--fast:cN-->` markers.
The compiled server bundle `.fast/dist/server/index.js` is correct, but `fast start` does not run it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Fix | Register the SSR compiler plugin before `fast start` imports the manifest or any route module, the same as dev (without devtools or HMR options) | Make `fast start` run `.fast/dist/server/index.js` (PRD-92's job) |
| Guard | e2e-prod asserts compiler output: compute markers in reactive text, and a `<Show>` false branch whose body never runs | Unit test only |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** Under `fast start`, every route module, layout and component is compiled by the Fast compiler
for SSR, exactly as in `fast dev` (minus dev-only instrumentation).
**FR2** The server HTML of a built app matches dev for the same page: compute markers present, thunked
children not built when hidden, PPR holes not built in the shell.

## Testing

- e2e-prod: compute markers present; a hidden `<Show>` branch's body does not run; flip the PPR prod
  item 1 `fixme`.
- A CLI test that `fast start` registers the compiler plugin before the first route import.
- Every e2e config and `verify:scaffold`.
