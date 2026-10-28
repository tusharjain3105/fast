# PRD-78 solution note

## What shipped

- **Body cap (task 1).** `security.bodyLimit` (default 1 MiB): a declared `Content-Length` over the cap gets 413 unread; chunked, duplicated or malformed lengths are counted while streaming and stopped at the cap. Applied outermost, so handlers, RPC, middleware and pages are all covered. `false` lifts it and Bun's own limit. Studio skips it under `fast dev`.
- **Hidden errors (task 2).** Under `fast start`, an unexpected error in a handler, RPC, middleware, loader or render answers a generic message with a request id; the log line has the id, stack and cause chain. `error(status, message)` still sends its message. Dev unchanged. Off switch: `security.hideErrors: false`.
- **Cookies (task 3).** Defaults `Path=/`, `HttpOnly`, `SameSite=Lax`, `Secure` under `NODE_ENV=production`; explicit options win. `Fast.server.cookies.set()` now reaches the response from handlers, loaders and pages, which become `Cache-Control: private, no-store`. Handlers can read their own body.
- **CSRF (task 4).** A 32-byte token in a `__Host-` cookie (`fast-csrf` over http in dev) plus a matching form field, compared in constant time, bound to the session only with the database session adapter. POST always, and PUT, PATCH, DELETE with a body, are checked for form, multipart, text/plain and untyped bodies; JSON is left to the browser's preflight. Routing answers 405 before the check. Off switches: `security.csrf: false`, per route `export const csrf = false`. Starters, templates and website forms send the token.

## Decided

| Decision | By |
|---|---|
| `__Host-` cookie token with no server secret; cookies reaching the response built here | user, 2026-10-25 |
| 1b session binding only with the database adapter, 2a check untyped POSTs, 3a per-route opt-out, 4a `Path=/`, 5a `Secure` by `NODE_ENV` | user, 2026-10-25 ("go as suggested") |
| Bodyless PUT, PATCH, DELETE skip CSRF; 405 before CSRF | user, 2026-10-25 ("1b, 2b") |
| `ctx.body` parsed only under a JSON Content-Type | PM, review log 2026-10-26 |

## What running it found

- Review caught a malformed `Content-Length` slipping past the cap and `undefined` cookie options erasing the defaults; both fixed before task 3.
- Apps that posted without a body were refused by the untyped-body rule; they now send a JSON body.
- Merging main (flows, Studio Flows panel, dev mail) needed no change: Studio paths skip CSRF only while Studio is on, which is never under `fast start`, and Studio keeps its own Origin check.
- Not fixed, logged for later: a token-less POST to a path with no route answers 403, not 404; the chunked-body rebuild drops `req.signal`; cookie `name`, `path` and `domain` are not sanitised (developer-supplied); with `bodyLimit: false` the CSRF check buffers a whole form body to find its token.

## Counts

- `bun run test`: 4655 pass, 15 skip, 2 fail (the pre-existing CSP nonce tests in `bench/harness/tests/fast-shell.test.ts`, also failing on main).
- `bun run check`: clean. `CI=1 bun run test:e2e`: 249, 23, 19 (1 skipped), 20, 75, 52 passed.
