# PRD - PRD-146: Login and API routes can be rate limited, keyed on the real client IP behind a proxy

**Type:** feature
**Services:** `@fast/core` (`rateLimit()`, `ctx.ip`, `ctx.protocol`), `@fast/cli` (`server.trustProxy`), `@fast/cache` (store), docs
**Depends on:** PRD-78 (cookie `Secure` detection reads the scheme). `@fast/cache` memory and Redis adapters (done).
**Approved:** 2026-10-25 (user: "I'll go as recommended": rate limiting and trusted proxy together (2a), `rateLimit()` per directory, nothing limited by default (3a))

## Overview

Fast has no rate limiting, so a login, signup or OTP route can be called as fast as a script can send. Behind a load balancer the problem is worse: the socket address is the proxy's, so any per-IP limit, access log or `Secure` detection sees one client. Reading `X-Forwarded-For` blindly is no better, since any client can set it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Placement | `rateLimit()` is a middleware you put in a `_middleware.ts`; it covers that directory, pages, handlers and `rpc()` beneath it. Nothing is limited unless added (user: 3a) | A config default; config only |
| Store | `@fast/cache` adapter: memory by default (one process), Redis for several; the store is a parameter | Built-in memory only |
| Algorithm | Sliding window counter (two fixed windows weighted), O(1) per request | Token bucket; fixed window |
| Key | `(ctx) => ctx.ip` by default; any function (user id, email from the body, route) | IP only |
| Over the limit | 429 with `Retry-After` and `RateLimit-Policy` / `RateLimit` headers (IETF draft fields), problem+json body (as PRD-145) | Silent drop |
| Client IP | `ctx.ip` and `ctx.protocol`: the socket address and scheme unless `server.trustProxy` lists the proxy (CIDRs, `"loopback"`, or a hop count); then the rightmost untrusted `X-Forwarded-For` entry and `X-Forwarded-Proto` | Always trust the headers |
| Off switch | Remove the middleware; `trustProxy` unset means headers are ignored | |

## The shape

```ts
// routes/auth/_middleware.ts
import { rateLimit } from "@fast/core/server";
import { redisCache } from "@fast/cache";

export default rateLimit({ window: "1m", max: 10, store: redisCache(process.env.REDIS_URL) });

// routes/api/_middleware.ts: per user when signed in, per IP otherwise
export default rateLimit({ window: "1m", max: 120, key: (ctx) => ctx.session?.userId ?? ctx.ip });

// fast.config.ts
export default defineConfig({ server: { trustProxy: ["10.0.0.0/8"] } });
```

## Functional requirements

**FR1 rateLimit().** Counts per key in the window, answers 429 with the headers above past `max`, adds the `RateLimit` headers to passing responses, and works with the memory and Redis stores.

**FR2 Client IP and scheme.** `ctx.ip` and `ctx.protocol` follow `trustProxy` as decided; PRD-78's `Secure` cookie detection and the access log (PRD-147) use them. Typed in `fast.config.ts`, in `CONFIG_KEYS`.

## Testing

- Unit: the window maths at boundaries; key functions; header values; `trustProxy` parsing (CIDR, loopback, hop count) and spoofed `X-Forwarded-For`.
- CLI: dev and `fast start`, memory store; Redis contract test skipped without a server, as `@fast/cache` does.
- e2e: the 11th login attempt in a minute gets 429 and the page shows the message.

## Migration

- Blog starter and the create-fast auth template add `rateLimit()` to their auth routes.
- Docs: a "Rate limiting" page and `trustProxy` in the config table; PRD-130 deploy kit mentions `trustProxy`.

## Out of scope

- A global limit in config.
- Bot detection, CAPTCHA.
