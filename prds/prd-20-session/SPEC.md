# PRD-20: Session Management

## Overview

Fast provides `createSession()` with pluggable adapters for session management. The cookie adapter encodes session data as a signed JWT in an `httpOnly` cookie — stateless and horizontally scalable. The database adapter stores session data server-side with only a session ID in the cookie. `createSession()` integrates with Elysia context via the `derive` pattern so session is automatically available in route handlers.

## Goals

- Stateless session option (JWT cookie) requiring no infrastructure
- Stateful session option (database) for large payloads or server-side revocation
- Consistent `{ get, set, destroy }` API regardless of adapter
- Automatic Elysia context integration via `deriveSession()`
- Secure defaults: httpOnly always on, secure auto-enabled in production

## API Surface

### createSession()

```ts
import { createSession } from 'fast/session'

const session = createSession({
  adapter: 'cookie',       // 'cookie' | 'database'
  secret: Bun.env.SESSION_SECRET,
  maxAge: 60 * 60 * 24 * 7,  // 7 days in seconds
  secure: true,            // auto-true in production
  sameSite: 'lax',
})
```

### Session API

```ts
const data = await session.get(request)
await session.set(response, { userId: '123', role: 'admin' })
await session.destroy(response)
```

### Elysia Integration

```ts
import { deriveSession } from 'fast/session'

app.use(deriveSession(session))

// In route handlers:
app.get('/profile', ({ session }) => {
  const { userId } = session.data
})
```

## Adapter Comparison

| Feature             | Cookie Adapter          | Database Adapter               |
|---------------------|-------------------------|--------------------------------|
| Storage             | Client-side JWT         | Server-side DB row             |
| Payload size limit  | ~4KB (cookie limit)     | Unlimited                      |
| Server-side revoke  | No                      | Yes (delete row)               |
| Infrastructure      | None                    | Requires DB (fast/db)         |
| Signing             | HMAC-SHA256             | Not required (ID only)         |

## Security Defaults

| Option    | Default                           |
|-----------|-----------------------------------|
| httpOnly  | Always `true` (not configurable)  |
| secure    | `true` when `NODE_ENV=production` |
| sameSite  | `'lax'`                           |
| maxAge    | `604800` (7 days)                 |

## Constraints

- `secret` must be at least 32 characters; throw on startup if shorter
- JWT algorithm: HS256
- Database adapter requires the `sessions` table to exist (created by db:migrate)
- `get()` returns `null` when no session exists or JWT verification fails
- Session data must be serialisable to JSON

## Out of Scope

- Session encryption (signing only for JWT adapter)
- Multi-session per user
- Sliding session expiry (maxAge is fixed at creation)
