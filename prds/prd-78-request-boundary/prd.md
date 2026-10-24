# PRD - PRD-78: The request boundary refuses forged forms, oversized bodies, and leaking errors by default

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `@fast/session`, docs
**Depends on:** PRD-48 (middleware, done), PRD-126 (`FastConfig`). Must land before PRD-49.
**Approved:** 2026-10-18 (the user asked for the body-size cap in new-app defaults; this promotes the design in [ROADMAP-security-by-default.md](../ROADMAP-security-by-default.md) "PRD-78", adopted by the PM under the 2026-10-11 delegation)

## Overview

Four gaps at the edge of every request, checked 2026-10-18:

- **No body cap.** Nothing in `packages/core/src/server` or the CLI limits a request body;
  a large upload is buffered whole.
- **Errors leak.** `packages/core/src/adapters/handler.ts` answers any thrown error with
  `{ error: message }`, in production too.
- **Cookies are soft.** `packages/core/src/server/cookie.ts` defaults to `sameSite: "lax"`
  only, with no `HttpOnly` and no `Secure`. `@fast/session` already hardens its own
  cookie, so the framework did it right in one place only.
- **No CSRF for forms.** RPC is protected by requiring JSON
  (`packages/core/src/rpc/endpoint.ts`). Form-encoded posts, which PRD-49's progressive
  forms depend on, have no token.

PRD-70 defers the body cap and hidden errors to this PRD (PRD-70 Review log, 2026-10-10).

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Wanted in new-app defaults | Yes (user, 2026-10-18: "Security headers and body-size cap") | Opt-in only |
| Body cap default | 1 MiB for route handlers and RPC, over it is a 413 refused before buffering; configurable per app (PM, 2026-10-18; user approved 2026-10-18) | 10 MiB; no default |
| Production errors | The client gets a generic 500 body; the server log gets the full error. Development is unchanged and reaches the overlay (roadmap) | Send the message |
| Cookie defaults | `HttpOnly` on and `Secure` in production, `SameSite=Lax`; a cookie that must be readable from JavaScript says `httpOnly: false` (roadmap) | Today's lax-only default |
| CSRF | Form-encoded and `text/plain` POSTs need a token issued with the form, bound to the session, checked on submit (roadmap) | Origin check only |
| Off switch | In `security`: `bodyLimit` (bytes or `false`), `hideErrors: false`, `csrf: false`; per-cookie options override the defaults. Typed on `FastConfig` and listed in `CONFIG_KEYS` like PRD-77's `security` keys (PM, 2026-10-25) | None |

## Functional requirements

**FR1 Body cap.** Bodies over `security.bodyLimit` get a 413 before they are buffered, for
route handlers and the RPC endpoint. `false` removes the cap.

**FR2 Hidden production errors.** In production, an unexpected throw in a handler, loader
or RPC returns a generic body with the request id; `error(status, message)` from PRD-74
still sends its message. The server log has the stack and cause.

**FR3 Cookie defaults.** `cookies.set("x", "y")` produces `HttpOnly`, `SameSite=Lax`, and
`Secure` in production. Explicit options win.

**FR4 CSRF tokens.** A token helper for forms, bound to the session; a form-encoded or
`text/plain` POST without a valid token is a 403. A token from one session fails in
another. JSON requests keep today's defence.

## Testing

- CLI: 413 before buffering, `false` off; production versus development error bodies; cookie attributes in each mode; cross-origin form POST refused, same-origin with token accepted, a cross-session token refused.
- e2e: a hand-written `<form>` posting to a route handler works with JavaScript off and is refused without its token (PRD-49's `<Form>` reuses the token later).

## Migration

- Add "no CSRF protection" to the `docs/README.md` gap list first, then remove it on ship.
- Docs: "Security" page sections; `PRODUCT.md`; PRD-70 FR2 and FR4 apply these.
- Apps that read cookies in client code set `httpOnly: false` explicitly.

## Out of scope

- Headers and CSP (PRD-77); rate limiting (PRD-72); the preflight (PRD-60).

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-25 | The e2e assumed PRD-49's forms exist | A hand-written form posting to a route handler | Testing |
| 2026-10-25 | New `security` keys | Typed and in `CONFIG_KEYS`, as PRD-77 | Decisions "Off switch" |
