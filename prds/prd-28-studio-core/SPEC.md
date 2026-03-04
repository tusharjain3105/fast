# PRD-28: Fast Studio Core

## Overview

Fast Studio is a built-in development dashboard that starts automatically on a separate port when running `bun fast dev`. It is part of the core framework (not a separate package), tree-shaken from production builds. Core features: Route Explorer, API Playground, and Server Logs.

## Goals

- Zero-configuration development tooling baked into the framework
- Comprehensive visibility into routes, API responses, and server errors
- No production footprint — Studio code is completely excluded from production builds
- Immediate discoverability — both URLs printed on dev start

## Architecture

```
bun fast dev
  ├── App server (port 3000)    → user application
  └── Studio server (port 3001) → Fast Studio UI
```

Studio is its own Elysia app on a separate port. It communicates with the app server via an internal IPC channel or shared in-process state.

## Features

### Route Explorer

Displays all registered routes with:
- Path and matched URL pattern
- HTTP methods supported
- Render mode: SSR | API | WebSocket | SSE
- Active guard (auth.required, auth.role, etc.)
- Live SSE/WS connection count (updated in real-time)

### API Playground

- Request builder pre-filled by clicking a route in Route Explorer
- Set method, path, headers, cookies, and body (JSON editor)
- Request type toggle: HTML / NAV / API (sets appropriate headers)
- Send button executes the request against the local app server
- Response panel: raw HTTP response, parsed JSON tree, headers

### Server Logs

- Structured log stream for every inbound request
- Columns: timestamp, method, route, status code, duration
- SSR component error display with component stack trace
- Hydration mismatch warnings with component path
- Filters: log level (info/warn/error), route prefix, status code range

## Studio UI Technology

Studio UI is built with Fast itself (dog-fooding). It uses:
- Fast SSR for the shell
- `live()` for real-time log streaming
- `query()` for route and session data fetching

## Zero-Config Activation

```sh
$ bun fast dev

  App running at:    http://localhost:3000
  Studio running at: http://localhost:3001
```

Studio port is configurable via `fast.config.ts`:
```ts
export default defineConfig({ studio: { port: 3001 } })
```

## Production Exclusion

- All Studio code is in `src/studio/` directory
- Build plugin checks `NODE_ENV` and replaces Studio imports with empty modules
- No Studio code appears in production bundle — verified by build size test

## Constraints

- Studio must not interfere with app server port or routing
- Studio server must share the app's route registry (in-process, same Bun process)
- Studio must remain functional if app server has an uncaught error
- Studio UI must work without hot-reload (served as static from the framework package)

## Out of Scope

- Studio authentication (development-only, localhost)
- Studio in CI/testing environments
- Advanced panels (PRD-29, PRD-30)
