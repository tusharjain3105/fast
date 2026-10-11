# PRD - PRD-81: Studio 2 foundation: traces, Requests, Speed, Playground

**Type:** feature
**Services:** `@fast/cli` (Studio, dev server), `@fast/core` (rpc, middleware), `@fast/db`
**Approved:** 2026-10-10

## Overview

Studio today is five dark tabs that each show one list: routes, request logs, a
signal graph, a database browser and a request form. None of them answers the
question a developer actually has, which is "what just happened, and why was it
slow". The redesign (canvas: Fast Studio 2) replaces the tabs with one live model
of the running app, viewed through Live, Timeline, Requests, Agent, Playground and
Speed, plus a mini studio inside the app page.

This PRD builds the part everything else stands on, and the three server views
that need nothing from the browser:

- a **trace model**: every dev request becomes a tree of timed spans
  (middleware, guard, handler, rpc function, SQL, compile, SSR), kept in a ring
  buffer and streamed to Studio;
- the **Studio 2 shell** in the new visual language, replacing the old one at
  `/__studio`;
- **Requests** (the request X-ray, server half), **Speed** (render mode per page,
  why, and dev timings) and **Playground** (Postman-like, built from the app's own
  routes and server functions).

Live canvas, causality timeline, mini studio, the agent bridge and production
measurement are later PRDs. They reuse this trace model.

## Background

- Timings exist but are thrown away. The dev server measures compile, SSR and
  total time per page (`cli/src/index.ts`, the page branch) and prints them; the
  log buffer keeps only the total. RPC calls (`/__fast/rpc`) are not logged at all.
- `createLogBuffer` (`cli/src/studio/logs.ts`) is a flat ring buffer of
  `{method, path, status, durationMs, kind}`. It has no notion of a span or a parent.
- Request context already flows through `AsyncLocalStorage`
  (`core/src/server/context.ts`), so a dev-only trace context can ride the same
  mechanism without threading arguments through every call.
- The RPC registry (`core/src/rpc/registry.ts`) knows every `rpc()` export as
  `modulePath#export`. The route table knows every page, `route.ts` handler and
  `ws.ts`. Together they are the Playground's endpoint list; nothing has to be
  declared twice.
- Render mode is set by `export const renderMode` on a page, default `ssr`
  (`static | isr | ppr | ssr`). `core/src/ssr/auto-detect.ts` exists but is
  deliberately not wired up, because a unified route file's handler can drag a
  static page to `ssr` (PRD-38). Speed may use it only to *suggest*, on stripped
  page source, never to decide.

## Functional requirements

**FR1 Trace model.** In dev only, each request handled by the dev server gets a
trace: `{ id, startedAt, method, path, kind, status, durationMs, spans[] }`, where
a span is `{ id, parentId, name, kind, startMs, durationMs, attrs }` with `startMs`
relative to the trace start.
- Span kinds: `request`, `middleware` (one per entry), `guard`, `handler`
  (`route.ts`), `rpc` (the function body, attr `fn: "server/todos.ts#addTodo"`),
  `load` (page module import), `compile`, `render` (SSR, attr `renderMode`),
  `sql` (attr `sql`, params count, rows), `error`.
- A `span(name, kind, fn, attrs?)` helper records nested spans through
  `AsyncLocalStorage`. Outside a trace, or outside dev, it calls `fn` and records
  nothing.
- The database handle apps use (`createDb()` from `@fast/core/server`, whose
  `_db` every app and the scaffold query directly) reports each statement to the
  active trace with its SQL text, duration and row count, through a
  process-global hook that `@fast/db` can also report to without depending on
  core. Parameter values are never recorded. (Amended during build: the first
  draft named `@fast/db`, which only auth and session use.)
- A bounded trace buffer (default 500 traces) replaces `LogBuffer`, with the same
  snapshot + subscribe shape. Old consumers of `LogBuffer` move to it.
- Every response from the dev server carries `X-Fast-Trace: <id>`, so a caller
  (the Playground, later the mini studio) can open the exact trace.

**FR2 Studio 2 shell.** `/__studio` serves the new UI:
- design tokens from the canvas (warm light ground, Geist and Geist Mono,
  orange = browser/reactive, blue = server/data), light by default, dark from
  `prefers-color-scheme` and a toggle that is remembered;
- top bar: brand, app name and port, view nav, connection status;
- views in this PRD: **Requests**, **Speed**, **Playground**. The old **Signals**
  graph and **Database** panel stay reachable in the new shell, restyled, until
  the PRDs that supersede them (Live canvas, and a data view) land;
- the old Routes, Logs and API Playground panels are deleted;
- usable at 390 px wide: nav wraps, side panels stack.

**FR3 Requests (server X-ray).** Live list of traces, newest first, filterable by
kind and status. Selecting one shows:
- a waterfall of its spans on a shared time axis, nested by parent;
- the route: file, layout, guard, render mode;
- server context: which cookie *names* were sent (never values), which
  middleware ran and for how long, and whether one answered early. (Amended
  during build: "whether a session was present" was dropped. A session is
  whatever the app's middleware decides it is, so Studio cannot tell one apart
  without guessing; the cookie names show what it would have guessed from.)
- the response: status, HTML or JSON size, and the size of the serialized
  hydration state for pages;
- errors with the failing file and line, source-mapped.
The browser half of the waterfall (paint, hydrate, interactive) is out of scope:
it needs the client bridge built for the Live canvas.

**FR4 Speed and render modes.** One row per page:
- render mode as declared, and why: "exports renderMode = ...", or "default ssr";
- dev timings from the trace buffer: server time p50 and p75 with compile time
  excluded, HTML size, sample count. Labelled as dev timings;
- a suggestion when `detectRenderMode` on the stripped page source says a faster
  mode is possible than the one declared (e.g. `ssr` page reading no request
  data: "could be static"), with the one line to add and a copy button. No file
  is written;
- selecting a page shows where its server time goes (load, compile, render, SQL,
  middleware) aggregated over its recent traces;
- a strip explaining the four modes, with how many pages use each.

**FR5 Playground.** Postman for this app, with nothing to import:
- the endpoint list is built from the route table and the RPC registry: server
  functions (grouped by module), `route.ts` methods, pages (as HTML or as a nav
  partial) and websockets (listed, not callable here);
- calling a server function goes through the real `/__fast/rpc` endpoint with the
  real codec, so middleware and context apply exactly as for the app;
- request editor: path params, query, headers, JSON body; response: status, time,
  size, headers, body, and a **Trace** tab that opens the trace from `X-Fast-Trace`;
- history mixes your calls with the app's own recent calls from the trace buffer;
  selecting one loads it into the editor;
- copy as `curl`.

## Non functional requirements

- **Dev only.** Nothing is recorded in `fast build` output or `fast start`:
  tracing is switched on only by a dev server with Studio enabled, and until then
  every span call is a straight call. Verified against a built app: responses
  carry no `X-Fast-Trace` and the trace API does not exist.
- **Cheap.** Tracing adds under 0.3 ms to a dev request with no SQL (measured in a
  test against a page with tracing off and on, 200 requests).
- **No secrets.** Traces never hold cookie values, header values other than an
  allowlist (content-type, accept, x-fast-nav), SQL parameters or request bodies.
  The Playground's own request body is kept only in the browser.
- **One shape for every consumer.** Traces are plain JSON behind
  `GET /__studio/api/traces` and `GET /__studio/api/traces/:id`, so the later MCP
  bridge for Claude Code reads the same data the UI does.
- Studio is built with Fast, as today, and follows the repo's coding guidelines.

## Out of scope

- Live canvas, X-ray overlay, causality timeline, rewind and replay.
- Mini studio inside the app page (replaces the floating launcher later).
- Agent, and the MCP bridge to Claude Code.
- Production-build measurement, client JS size and browser timings in Speed.
- Playground: forms generated from TypeScript signatures, "call as" another user,
  dry run in a transaction, and saving a call as a test.
- Writing render mode changes to source files from Studio.

## Success metrics

- Every request in the dev server, including RPC calls, appears in Requests with
  its spans, and every response carries `X-Fast-Trace`.
- The riffline and blog apps show non-empty Speed rows for every page, and at
  least one honest suggestion or none, never a wrong one (checked against the
  auto-detect stripping test).
- A server function can be called from Playground and its trace opened in one
  click, with middleware applied.
- `bun run check`, `bun test` and the Studio e2e specs pass.
