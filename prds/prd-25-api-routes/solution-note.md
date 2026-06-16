# Solution Note — PRD-25: API Routes + Dual-Response GET

**Type:** feature
**Services:** `@fast/core` (router, server, adapters, ssr), examples/tests
**Date:** 2026-06-16

## Problem Statement

Fast currently serves only `page.tsx` routes (SSR/HTML). There is no way to define
backend API endpoints, and a page URL cannot also serve JSON to a programmatic
consumer or a partial payload to client-side navigation. Consumers must choose
between "a page" and "an API" — they can't share a URL.

PRD-25 adds **file-based `route.ts` handlers** and a **dual-response GET** so a
single URL can serve full HTML (browser), a JSON partial (SPA navigation), or a
JSON API response (programmatic), selected by request headers.

This is the foundation the auth chain depends on: PRD-23 (OAuth) auto-registers
`GET /auth/oauth/:provider` and `GET /auth/callback/:provider`, which require the
`route.ts` registration infrastructure built here.

## Proposed Solution

Build additively on existing infrastructure — no rewrites to SSR, routing, or
server context (the Explore map confirmed they already support this).

1. **Route handler discovery** — extend the scanner to find `pages/**/route.ts`
   (alongside `page.tsx`), dynamically import each, and collect named method
   exports (`GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS`). Path-mapping reuses the
   existing `scanner.ts` segment convention (`[id]`→`:id`, `[...slug]`→`*`).
   Output: a `RouteHandler[]` (path, method, handler, filePath).

2. **Handler normalization** — a small wrapper that lets a handler return either
   a native `Response` (passed through) or a plain object (auto-serialized via
   `Response.json(obj, { status: 200 })`). Unhandled throws → `500` JSON
   `{ error: message }`.

3. **`getRequestType(request)`** — pure function returning `'html' | 'nav' | 'api'`:
   - `X-Fast-Nav: 1` present → `'nav'`
   - else `Accept` contains `application/json` → `'api'`
   - else → `'html'` (default)
   Lives in `server/request-type.ts`, exported from `@fast/core/server`.

4. **Dual-response GET** — in `fastElysiaPlugin`, accept the `RouteHandler[]`
   alongside the existing `RouteConfig[]`. For a path where both a `page.tsx` and
   a `route.ts` GET exist, register a single GET route that branches on
   `getRequestType`: `html`→ existing SSR render; `nav`→ JSON `{ html, head }`
   partial; `api`→ the `route.ts` GET handler. Paths with only `route.ts`
   register their methods directly; paths with only `page.tsx` keep current
   behavior (zero overhead — branching only added where co-located).

5. **Thin `FastAdapter` interface** — define
   `interface FastAdapter { handleRequest(req: Request): Promise<Response> }` as
   the documented seam for future Hono/Express adapters, and keep the Elysia
   implementation as the only concrete adapter. (Per your decision — Elysia-only.)

### Why this approach

- **Additive, low-risk.** Reuses `scanPages` conventions, the existing Elysia
  plugin, `renderToString`, and header utils. No change to core render/routing.
- **Zero-cost when not co-located.** Dual-response branching is only wired for
  paths that actually have both `page.tsx` + `route.ts`, satisfying the SPEC's
  performance constraint.
- **Matches the stack.** Bun + Elysia is what's used; we don't add Hono/Express
  deps for code with no consumer (avoids over-engineering per CLAUDE.md).

## Scope

### In Scope
- `route.ts` discovery + method-export extraction (new scanner function)
- Handler return normalization (Response | plain object) + error→500 JSON
- `getRequestType()` header detection
- Dual-response GET merge in the Elysia adapter (html/nav/api)
- `FastAdapter` interface (seam only)
- New exports from `@fast/core` / `@fast/core/server`
- Tests for all of the above; one example under the example app

### Out of Scope (deferred / per decision)
- **`fast/hono` and `fast/express` concrete adapters** — interface defined, no
  implementations (your call: Elysia-only now). PRD task 5 narrowed accordingly.
- Middleware files (`_middleware.ts`) — PRD-09
- `ws.ts` / `sse.ts` handlers — PRD-26 / PRD-27 (already done)
- Auth route registration — consumes this, but is PRD-23

## Files & Components Affected

| File/Module | Change Type | Reason |
|---|---|---|
| `packages/core/src/router/scanner.ts` | Modify | Add `scanRouteHandlers(dir)` to find `route.ts` + extract method exports |
| `packages/core/src/router/routes.ts` | Modify | `RouteHandler` type; helper to index handlers by path/method |
| `packages/core/src/server/request-type.ts` | Add | `getRequestType(request)` |
| `packages/core/src/adapters/elysia.ts` | Modify | Accept `RouteHandler[]`; register API methods; dual-response GET branch |
| `packages/core/src/adapters/types.ts` | Add | `FastAdapter` interface seam |
| `packages/core/src/index.ts` / `server.ts` | Modify | Export new symbols |
| `packages/core/tests/router/route-handlers.test.ts` | Add | Discovery + extraction tests |
| `packages/core/tests/server/request-type.test.ts` | Add | Detection tests |
| `packages/core/tests/adapters/elysia-api.test.ts` | Add | Registration + dual-response branching tests |

## Edge Cases & Risks

- **Co-location detection**: a path with `page.tsx` + `route.ts` GET must merge,
  not double-register (Elysia would otherwise error / shadow). Tested explicitly.
- **`nav` partial shape**: returns `{ html, head }`. The `head` updates are
  best-effort for now (page-level title/meta); full head-diffing is not required
  by the SPEC. Flagged as an open question below.
- **Plain-object vs Response** ambiguity: detect via `instanceof Response`;
  everything else is JSON-serialized.
- **Method casing**: handler exports are upper-case; Elysia methods are
  lower-case — normalize when registering.
- **`HEAD`/`OPTIONS`/`PATCH`**: register if exported; otherwise leave to Elysia
  defaults. No synthetic handlers.
- **Discovery cost**: `Bun.Glob` scan at startup only (prod uses manifest) — no
  per-request FS access.

## Dependencies

- No new npm dependencies (Elysia already present).
- Reuses: `scanPages` conventions, `fastElysiaPlugin`, `renderToString`,
  `getHeader`, `serverStorage`.

## Testing Strategy

Strict TDD, mirroring existing conventions (`bun test`, `describe`/`it`,
`new Elysia().use(plugin(...)).handle(request)` for adapter tests, `_routes`
reset in `beforeEach`):

1. **Discovery** (`route-handlers.test.ts`): fixture `pages/` tree → asserts all
   `route.ts` found, correct path mapping, correct method handlers extracted.
2. **Request type** (`request-type.test.ts`): all three branches + edge cases
   (multiple Accept values, missing headers, `X-Fast-Nav` precedence over Accept).
3. **Registration + dual-response** (`elysia-api.test.ts`): `GET/POST/DELETE`
   register and respond; plain-object→JSON; throw→500; co-located GET branches
   html/nav/api correctly; non-co-located paths unaffected.

Quality gates per task: `bun test` green + `bun check` (biome + `tsc --noEmit`) clean.

## Open Questions

1. **`nav` partial `head` payload** — is page-level `{ html, head: { title?, meta? } }`
   sufficient for now, or do you want full head-diffing? *Recommendation: keep it
   minimal (title + meta) this PRD; full diffing later.*
2. **`createFastApp()` factory** — the SPEC shows `import { createFastApp } from
   'fast/elysia'`. Today Elysia is wired inline in the CLI dev server. *Recommendation:
   keep wiring in the CLI/plugin for this PRD and treat `createFastApp` as a thin
   future convenience export — not required to satisfy the dual-response goal.*
   Confirm you're OK deferring the named `createFastApp` export.
