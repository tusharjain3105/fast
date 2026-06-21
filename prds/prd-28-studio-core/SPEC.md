# PRD-28: Fast Studio Core (reimagined — Tier 1 MVP)

## Overview

Fast Studio is a built-in development dashboard that surfaces what the dev server
already knows: every route, every request, and a live API workbench. This PRD
delivers the **Tier 1 MVP** — the shell plus three panels (Route Explorer, API
Playground, Server Logs). The Reactivity Graph and the database/session panels are
deferred to reimagined PRD-29 / PRD-30.

This is a deliberate reimagining of the original 15-panel, three-PRD spec. The
guiding cuts:

- **Same-origin mount, not a second server.** Studio lives at `/__studio` on the
  existing dev server (`packages/cli/src/index.ts`). Same process → direct access to
  the route registry, `wsClients`, and the future reactivity bridge. No cross-origin,
  no second `Bun.serve`, no IPC. (Original plan's port-3001 Elysia app is dropped.)
- **Build only what is uniquely Fast or nearly free given existing infra.** Route
  enumeration, request logging, and an API workbench are cheap because `_routes`,
  `scanPages()`, and the fetch handler already exist.
- **Dog-food Fast.** The Studio UI is authored with Fast itself (SSR shell + reactive
  primitives), proving the framework on a real internal app.

## Goals

- Zero-config: Studio is available at `/__studio` whenever `bun fast dev` runs.
- Comprehensive visibility into routes and live request activity with no setup.
- No production footprint — all Studio code is dev-only and never enters a prod build.
- Dog-food Fast: the UI is a Fast app.

## Architecture

```
bun fast dev  →  Bun.serve (port 3000)
                  ├── /                    → user application (SSR + hydration)
                  ├── /__studio            → Studio UI (HTML shell, Fast-rendered)
                  ├── /__studio/api/*       → Studio data endpoints (JSON)
                  └── /__studio/events      → Studio live channel (SSE) for log stream
```

A single new branch at the top of the dev server's `fetch(req, server)` handler
(`packages/cli/src/index.ts:566`) routes any `/__studio` request into a Studio handler
module. Everything runs in the same process, so the handler closes over the live
`routes` / `_routes` / `wsClients` references already in scope.

All Studio source lives in **`packages/cli/src/studio/`** (server handler + data
collectors) and **`packages/core/src/studio/`** is reserved for any shared dev-only
runtime hooks added in later PRDs (e.g. the reactivity bridge). Tier 1 needs no core
changes.

## Features

### 1. Route Explorer

Lists every registered route by reusing the existing scanner output (`scanPages`,
`scanRouteHandlers`, `scanWebSockets`) — no new discovery logic.

Per route:

- Path + matched URL pattern (and `:param` segments)
- Kind: `page` (SSR/static/isr/ppr) | `api` (route.ts) | `ws`
- Render mode for pages; HTTP methods for API routes
- Guard presence (whether the route defines a guard) — best-effort from the scan
- `navigation: "server"` flag (the nav-fetch opt-in from PRD-33.4)
- Live WS connection count for `ws` routes (from `wsClients`)
- A "Try it" action that deep-links the route into the API Playground

Data source: `GET /__studio/api/routes` returns the enumerated registry as JSON.

### 2. API Playground

A request workbench that executes against the **same** dev server (same origin → no
CORS).

- Method selector (GET/POST/PUT/PATCH/DELETE), path input, headers editor, JSON body editor
- **Request-type toggle: HTML / NAV / API** — NAV sets `X-Fast-Nav: 1` (exercises the
  PRD-33.4 nav-fetch JSON path); API sets `Accept: application/json`. This is the one
  place a developer can drive Fast's dual-response GET by hand.
- Send → shows status, duration, response headers, and a pretty/raw body view
- Copy-as snippet: `curl` and `fetch()` for the composed request
- Pre-fill from a Route Explorer "Try it" click (path + method seeded)

No new server endpoint required — the Playground calls the app's own routes directly
from the browser.

### 3. Server Logs

Replaces the single `console.log` at `cli/src/index.ts:1366` with a small structured
log sink that **both** prints (unchanged console output) **and** records/broadcasts.

- A `logEvent({ level, method, path, status, durationMs, kind, error? })` sink with a
  bounded in-memory ring buffer (last N, e.g. 500).
- Instrumentation covers **page SSR requests, API route handlers, and request errors**
  (today only 200 page renders are logged).
- `GET /__studio/api/logs` returns the current buffer (initial paint).
- `GET /__studio/events` is an SSE stream that pushes each new log entry live; the
  Studio UI consumes it with `live()`.
- UI: a virtualized/bounded table — timestamp, method, path, status (color-coded),
  duration, kind — with client-side filters (level, status range, path prefix).

## Studio UI Technology

Built with Fast (dog-fooding):

- Fast SSR renders the Studio shell HTML returned for `/__studio`.
- `live('/__studio/events')` streams server logs in real time.
- `query()` fetches the route list and the initial log buffer.
- `state()` / `store()` drive panel selection, filters, and the Playground form.

The Studio UI bundle is built/served by the same dev pipeline used for app pages, but
from the CLI package rather than the user's project.

## Zero-Config Activation

`bun fast dev` prints both URLs:

```
  App running at:     http://localhost:3000
  Studio running at:  http://localhost:3000/__studio
```

`bun fast studio` (currently a stub at `cli/src/index.ts:1964`) opens the Studio URL
(prints it, and best-effort opens the browser).

Opt-out via `fast.config.ts`:

```ts
export default defineConfig({ studio: false })           // disable entirely
export default defineConfig({ studio: { path: "/__studio" } })  // customise mount path
```

## Production Exclusion

- Studio is only wired in when the dev server runs (`isDev`); the `/__studio` branch is
  guarded so it never serves in a production build.
- All Studio code lives under `packages/cli/src/studio/` and is imported only on the
  dev path, so it is absent from emitted production bundles.
- Verified by a test asserting `/__studio` returns 404 when `isDev` is false.

## Constraints

- Studio must not alter app routing or collide with any user route (the `/__studio`
  prefix is reserved; document it).
- Studio must remain reachable even if a user page throws during SSR (the log sink and
  route endpoint must not depend on a successful page render).
- The log ring buffer is bounded — no unbounded memory growth on a long dev session.
- Same-origin only; no auth (dev/localhost), matching the original scope.

## Out of Scope (this PRD)

- Reactivity Graph + Component/Signal Inspector → reimagined PRD-29 (requires core
  engine instrumentation + a browser→Studio bridge).
- Database, Session/Auth, Real-time Monitor, Form Inspector, Build Analyzer →
  reimagined PRD-30 (much of it wraps existing tools like `db:studio`).
- Studio authentication, Studio in CI, production monitoring.
