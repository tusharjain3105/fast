# PRD-21: Server State

## Overview

Server state encompasses cookies, request/response headers, and `Fast.server` — a request-scoped context object available during SSR. `Fast.server` is `null` on the client. Cookies and headers are accessed via Elysia context in route handlers. Custom per-request state is added via Elysia's `derive` pattern.

## Goals

- Provide ergonomic access to cookies and headers within route handlers
- Make request-scoped server context available during SSR rendering
- Guarantee strict isolation between concurrent SSR requests
- Enable composable per-request state via derive helper factories

## API Surface

### Cookie API (route handler context)

```ts
app.get('/route', ({ cookie }) => {
  const value = cookie.get('theme')
  cookie.set('theme', 'dark', { maxAge: 86400, httpOnly: true })
  cookie.delete('theme')
})
```

### Headers API (route handler context)

```ts
app.get('/route', ({ headers, set }) => {
  const lang = headers['accept-language']
  set.headers['x-powered-by'] = 'Fast'
})
```

### Fast.server (SSR context)

```ts
// In page components during SSR:
import { Fast } from 'fast'

const ctx = Fast.server  // null on client
if (ctx) {
  const { cookies, headers, session, user } = ctx
}
```

### Derive Pattern Helpers

```ts
import { deriveUser, deriveLocale } from 'fast/server'

app.use(deriveUser(session))       // adds ctx.user
app.use(deriveLocale())            // adds ctx.locale from Accept-Language
```

## Request Lifecycle

```
Request →
  Elysia middleware chain →
    derive plugins (session, user, locale) →
      route handler →
        SSR render (Fast.server populated) →
          response
```

## Fast.server Shape

```ts
interface FastServerContext {
  cookies: CookieAPI
  headers: Record<string, string>
  session: SessionData | null
  user: User | null
  locale: string
}
```

## Constraints

- `Fast.server` must be per-request scoped using AsyncLocalStorage
- `Fast.server` must be `null` on the client — no isomorphic leakage
- `Fast.server` must be destroyed (storage run scope exited) after response
- Cookie and header reads in SSR must reflect the actual request

## Out of Scope

- Response streaming during SSR
- Multi-locale routing (locale only surfaced, not acted upon here)
