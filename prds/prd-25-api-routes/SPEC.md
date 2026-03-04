# PRD-25: API Routes + Dual-Response GET

## Overview

File-based route handlers (`route.ts`) are auto-discovered and registered into Elysia. A GET request to a page route can be served as full HTML (SSR), partial navigation response, or JSON API response based on request headers. This enables the same URL to serve both browser and API consumers without duplication.

## Goals

- File-based API routes with zero configuration
- Single URL surface for browser navigation, SPA navigation, and API consumption
- Adapter pattern enabling Fast to run on Elysia, Hono, or Express
- Clean request type detection via standard headers

## API Surface

### File-based Route Handlers

```
pages/
  users/
    route.ts      → /users (GET, POST, PUT, DELETE)
    [id]/
      route.ts    → /users/:id
```

```ts
// pages/users/route.ts
export const GET = async ({ params, query }) => {
  return Response.json(await db.query.users.findMany())
}

export const POST = async ({ body }) => {
  const user = await db.insert(users).values(body).returning()
  return Response.json(user, { status: 201 })
}
```

### Request Type Detection

| Condition                              | Type  | Response          |
|----------------------------------------|-------|-------------------|
| Accept: text/html (no X-Fast-Nav)     | html  | Full SSR HTML     |
| X-Fast-Nav: 1                         | nav   | JSON partial      |
| Accept: application/json               | api   | route.ts handler  |

```ts
import { getRequestType } from 'fast/server'

const type = getRequestType(request) // 'html' | 'nav' | 'api'
```

### Dual-Response GET

When both `page.tsx` and `route.ts` exist at the same path:

```ts
// Merged Elysia GET handler (internal):
GET /users:
  html → SSR render page.tsx
  nav  → JSON { html: partialHtml, head: headUpdates }
  api  → call route.ts GET handler
```

### Server Adapters

```ts
// fast/elysia (default)
import { createFastApp } from 'fast/elysia'
const app = createFastApp({ ... })

// fast/hono
import { createFastApp } from 'fast/hono'

// fast/express
import { createFastApp } from 'fast/express'
```

## Route Discovery

- Scanned at startup in development
- In production, discovered routes are pre-listed in the route manifest (PRD-17)
- Discovery uses Bun.Glob to find `**/route.ts` files under `pages/`
- Named exports `GET | POST | PUT | DELETE | PATCH | HEAD | OPTIONS` are registered

## Constraints

- Route handler exports must be async functions or return Response/plain object
- When returning a plain object, it is automatically JSON-serialised with status 200
- Dual-response merging must not impact performance when only one of page.tsx/route.ts exists
- Server adapters must not require changes to route handler code

## Out of Scope

- Middleware files (`_middleware.ts`) — handled in routing PRD
- WebSocket handlers in route.ts (separate ws.ts — PRD-27)
- SSE handlers in route.ts (separate sse.ts — PRD-26)
