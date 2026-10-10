# PRD-63 solution note: Studio 2 foundation

## What shipped

- **Traces** (`core/src/server/trace.ts`). Every app request the dev server answers
  is a tree of timed spans: middleware, `route.ts` handler, rpc function, page
  module load, compile, module queries, SSR render and SQL. `span()` nests through
  `AsyncLocalStorage`, so no user code passes anything along. A bounded buffer
  (500) serves `GET /__studio/api/traces`, `/api/traces/:id` and the SSE stream
  `/__studio/trace-events`, and every traced response carries `X-Fast-Trace`.
  Tracing is off until a dev server with Studio calls `enableTracing()`, so a built
  app records nothing and has no trace API (checked against riffline's production
  build). The log buffer is gone.
- **Timed SQL** (`core/src/server/trace-sqlite.ts`). `createDb()._db` is a Proxy
  over the `bun:sqlite` handle, so `query()`, `prepare()`, `run()` and `exec()`
  report SQL text, duration and rows. Never parameters. The hook is a
  process-global symbol so `@fast/db` can report too without depending on core.
- **Studio 2 shell** (`cli/src/studio/shell-styles.ts`, `ui/app.tsx`). The canvas's
  tokens, Geist and Geist Mono, light by default, dark from the OS until the toggle
  picks one (applied before first paint). Views live in the hash
  (`/__studio#/speed`). Routes, Logs and the old Playground are deleted; Signals and
  Database are restyled.
- **Requests** (`ui/requests.tsx`, geometry in `ui/waterfall.ts`). Live list with
  kind and error filters, a span waterfall on one axis, the boundary row (HTML and
  hydration-state size), route, cookie names, middleware, response and SQL.
  Replay and copy as curl in the top bar.
- **Speed** (`cli/src/studio/speed.ts`, `ui/speed.tsx`). Per page: render mode and
  why, p50/p75 server time with compile spans subtracted, HTML size, self time per
  span kind, and a suggestion with the line to add. **Measure** requests every page
  without params five times.
- **Playground** (`cli/src/studio/playground.ts`, `ui/playground.tsx`). Endpoints
  from the route list and the rpc registry. Server functions go through
  `/__studio/api/playground/rpc`, which encodes with the real codec and posts to
  `/__fast/rpc` with the Studio tab's cookies. Body, Headers and Trace tabs, a
  history that lists your calls once and the app's own calls beside them, copy as
  curl, ⌘↵ to send.
- **`h()` creates SVG in the SVG namespace** (separate commit). Studio's icons are
  inline SVG, and every SVG built in the browser had been an unknown HTML element.

## Decisions

- **Suggestions only when provably safe.** `detectRenderMode()` reads reactivity,
  not data, so a page that calls `query(`, `rpc`, a `.server` module, `fetch(` or
  `Fast.server` gets no suggestion, nor does a guarded page, nor any page whose
  layout reads the request or loads data. Handlers are stripped first (PRD-38). A
  layout's own `state()` does not block a suggestion: the detector would call it
  ssr, but local UI state does not read the request.
- **Session presence was dropped from Requests.** A session is whatever the app's
  middleware decides; Studio shows cookie names instead of guessing.
- **SQL through `createDb()`, not `@fast/db`.** Every app and the scaffold query
  `db._db` directly; `@fast/db` is used only by auth and session. Its drizzle path
  can report through the same global hook, and does not yet.
- **The SSE streams open with a comment.** Without a first byte the browser's
  EventSource never fired `open`, so Studio said "reconnecting" while receiving.
- **Studio UI modules import each other without extensions**; the dev server's
  Studio asset handler resolves `.tsx` and `.ts`.

## What running it found

- A root `_middleware.ts` in the e2e fixture broke 8 binding specs: a covered path
  reaches the server on client navigation. The middleware the Playground proves
  runs is scoped to `/traced`.
- Every view was screenshotted against the fixture app at 1440 px in both themes and
  at 390 px, and compared with the artboards. Fixes that came from looking:
  filter wrapping in the rail, sub-0.1 ms spans printing `0.0ms`, rpc traces titled
  `POST /__fast/rpc`, truncated span names, duplicate history rows, the waterfall's
  name column crushing its axis on a phone, and the view nav wrapping.

## Verification

- `bun run test`: all pass. New: trace, sqlite, rpc and middleware spans, request
  filter, cookie names, Speed report and suggestions, endpoint catalog, rpc calls,
  waterfall geometry and formatting, trace endpoints and the shell.
- `bunx playwright test`: 73 pass, including the Studio 2 suite (shell, theme,
  phone width with no horizontal scroll for every view, Requests, Speed, Playground
  with middleware, Signals, Database) and the trace specs.
- riffline production e2e: a built app sends no `X-Fast-Trace` and 404s the trace API.

## Left for later

- PRD-64: Playground typed forms from TypeScript signatures, call as another user,
  dry run in a transaction, save as test, and Speed's Apply.
- Live canvas, mini studio, causality timeline, the Claude Code bridge, browser-side
  timings, and production measurement in Speed.
