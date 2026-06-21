# PRD — PRD-25: API Routes + Dual-Response GET

**Type:** feature
**Services:** `@fast/core`
**Approved:** 2026-06-16

## Overview

Add file-based `route.ts` handlers and dual-response GET to Fast so a single URL
can serve full HTML (browser SSR), a JSON partial (client navigation), or a JSON
API response (programmatic) based on request headers. Built additively on the
existing scanner, Elysia plugin, SSR pipeline, and server-context utilities.
Scope is Elysia-only; a thin `FastAdapter` interface documents the seam for
future Hono/Express adapters without implementing them.

## Functional Requirements

1. `pages/**/route.ts` files are discovered at startup and their `GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS` exports registered at the mapped URL path.
2. Path mapping reuses the page convention: `[id]`→`:id`, `[...slug]`→`*`, `index`/`route` at a dir maps to that dir's path.
3. A handler may return a native `Response` (passthrough) or a plain object (auto `Response.json`, status 200); a thrown error yields `500 { error: message }`.
4. `getRequestType(request)` returns `'html' | 'nav' | 'api'`: `X-Fast-Nav: 1`→`nav`; else `Accept` includes `application/json`→`api`; else `html`.
5. When a path has both `page.tsx` and a `route.ts` GET, a single merged GET route branches: `html`→SSR render; `nav`→JSON `{ html, head: { title?, meta? } }`; `api`→`route.ts` GET handler.
6. Paths with only `page.tsx` retain current behavior with no added per-request cost.

## Non-Functional Requirements

- **Performance:** Discovery is startup-only (prod uses the route manifest); no per-request filesystem access. Dual-response branching is wired only for co-located paths.
- **Security:** Handlers run inside the existing `serverStorage` request scope; no new auth surface introduced here (consumed by PRD-23). Errors return sanitized `{ error: message }` without stack traces.
- **Reliability:** Co-located paths must not double-register; method casing normalized; unhandled throws are contained to 500 responses.

## Implementation Plan

### Service: @fast/core
1. Extend `router/scanner.ts` with `scanRouteHandlers(dir)` (Bun.Glob, dynamic import, method-export extraction) and add `RouteHandler` to `router/routes.ts`.
2. Add handler-result normalization (`Response` vs plain object vs throw→500).
3. Add `server/request-type.ts` `getRequestType(request)` and export it.
4. Extend `adapters/elysia.ts` (`fastElysiaPlugin`) to accept `RouteHandler[]`, register API methods, and branch co-located GET by request type.
5. Add `adapters/types.ts` `FastAdapter` seam; wire public exports; add an example.

## Testing Plan

### Unit / Integration Tests (@fast/core, strict TDD — tests written first)
- `tests/router/route-handlers.test.ts` — discovery finds all `route.ts`, correct path mapping, correct method extraction.
- `tests/server/request-type.test.ts` — all three detection paths + edge cases (multiple Accept values, `X-Fast-Nav` precedence, missing headers).
- `tests/adapters/elysia-api.test.ts` — method registration + responses; plain-object→JSON; throw→500; co-located GET branches html/nav/api; non-co-located paths unaffected.

### Manual Verification
- Example app: co-located `page.tsx` + `route.ts`; confirm `html`/`api`/`nav` responses via `app.handle()` / curl.

## Success Criteria

- [ ] `route.ts` handlers discovered and registered (all methods)
- [ ] `getRequestType` correct across html/nav/api + edge cases
- [ ] Dual-response GET branches correctly; non-co-located paths unchanged
- [ ] Handler returns normalized (Response | object | error→500)
- [ ] `FastAdapter` interface exported; new symbols exported from core/server
- [ ] All relevant lint and type checks pass (`bun check`)
- [ ] No regressions — full `bun test` suite green

## Out of Scope

- `fast/hono` and `fast/express` concrete adapters (interface only; deferred)
- `createFastApp()` named convenience export (Elysia wiring stays in CLI/plugin)
- `_middleware.ts` (PRD-09), `ws.ts`/`sse.ts` handlers (PRD-26/27), auth routes (PRD-23)
- Full head-diffing for `nav` partials (minimal title/meta only)
