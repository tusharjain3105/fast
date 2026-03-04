# PRD-29: Fast Studio Advanced

## Overview

Advanced Studio panels covering the framework's unique capabilities: Reactivity Graph visualisation (unique to Fast), Real-time Monitor for SSE/WS connections, Session/Auth Inspector, and Component Inspector showing signal subscriptions per component.

## Goals

- Give developers unprecedented visibility into Fast's fine-grained reactivity system
- Surface real-time communication activity in an interactive monitor
- Enable session debugging and forced expiry without database access
- Show component-level signal subscriptions and re-render counts for performance profiling

## Features

### Reactivity Graph

A visual dependency tree of all reactive nodes in the current application:

- Nodes: `state()`, `store()`, `compute()`, `query()` — each shown with name, type badge, and current value
- Edges: dependency arrows showing which nodes depend on which
- Real-time: node values update live as signals change (via SSE from Studio server)
- Interaction: click a node to highlight all dependents and dependencies
- Diagnostics: circular dependency detection highlighted in red with cycle path

### Real-time Monitor

Live event stream for SSE and WebSocket activity:

- Each row: timestamp, connection ID, route, event type, payload preview
- Expandable payload: full JSON view on click
- Pause/resume: freeze the stream while inspecting
- Replay: re-send a captured event to the server for debugging
- Manual emit: send a custom event to a specific connection or room

### Session & Auth Inspector

- Active sessions list: user info (email, name, avatar), session ID, created at, expires at
- Force expire: invalidate a session immediately from Studio UI (calls Studio API)
- Cookie inspector: view all cookies for the current Studio browser session
- Auth event log: chronological list of sign-ins, sign-outs, failures, and password resets

### Component Inspector

- Component tree for the currently rendered page (from last SSR or navigation)
- Per-component props display
- Signal subscriptions: which `state()`, `store()`, or `compute()` nodes each component reads
- Re-render count: number of times each component has re-rendered since page load
- `<Dynamic>` PPR boundary visualisation: show which parts of the page are partial-prerendered vs deferred

### Form Inspector

- All active `form()` instances on the current page
- Live field values, touched state, and validation errors per field
- Validation rule display (which validators are attached)
- Submit history: list of past submissions with full payload and server response

## Architecture

All advanced panels communicate with the app via:
1. `GET /studio/api/*` endpoints for snapshots
2. `GET /studio/events` SSE stream for real-time updates (named event channels per panel)

The reactivity graph is maintained by the Fast reactivity engine which emits events to Studio when running in dev mode.

## Constraints

- Reactivity Graph must render graphs with 500+ nodes without browser jank (virtualised canvas or SVG with viewport culling)
- Real-time Monitor must handle 1000+ events/second without dropping updates (batched rendering)
- Session force-expire must work for both cookie and database adapters
- Component Inspector data is populated from the last render; it does not require a live browser connection
- All panels must degrade gracefully if the feature they inspect is not configured (e.g., no auth → Session Inspector shows empty state)

## Out of Scope

- Time-travel debugging (signal state history)
- Production monitoring (Studio is dev-only)
- Database panel (PRD-30)
