# PRD - PRD-100: @fast/auth works on Fast's own server and in the browser

**Type:** bug fix and feature
**Services:** `@fast/auth`, `@fast/core`, docs
**Depends on:** PRD-68 (replaces `auth.plugin`, which mounts only on Elysia, with a plain handler) and
PRD-88 (the CLI parses a body only if the handler reads it) and
PRD-70 FR1 (the `ctx.session` slot).
**Decided 2026-10-30 (PM, not asked):** PRD-70 FR1 owns the `ctx.session` field and its type; this PRD's root middleware fills it. Auth routes mount at `/api/auth/*` (PRD-68 FR2), so the client calls `/api/auth/get-session`, not `/auth/get-session`.
**Approved:** 2026-10-11 (PM, on the user's delegation; found while building PRD-98)

## Overview

Scaffolding real auth for PRD-98 showed that `@fast/auth` cannot be used as documented on Fast:

1. Its components (`SignIn`, `SignUp`, `SignOutButton`, `UserMenu`) need an `auth` instance, and
   `createAuth()` throws in the browser (it reads `Bun.env`; Fast's browser stub of `Bun` has no
   `env`). It would also put the auth secret and Better Auth's server code in the client bundle.
   `createDb` from `@fast/core/server` fails in the browser the same way.
2. `auth.plugin` mounts only on Elysia; Fast's server is `Bun.serve` with file routes (PRD-68).
3. Nothing fills `ctx.session`, which `requireAuth()` reads; there is no server-side way to read the
   session from a request.
4. `packages/cli/src/index.ts:1574` parses a route's POST body before the handler, so Better Auth's
   sign-up fails with "Body is disturbed or locked" (PRD-88).
5. `docs/data/auth-and-session.mdx` shows `google()` without `{ clientId, clientSecret }` and
   `createGuards(auth)` where the real call is `createGuards(pages)`.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Browser | A client-safe entry (`@fast/auth/client`, `createAuthClient()`) with provider list and user/session state; the components use it, never `createAuth()` | Make `createAuth()` browser-safe (still ships server code and the secret) |
| Session | `auth.getSession(request)` on the server, and a ready-made root middleware that fills `ctx.session` and skips the auth routes | Each app calls `/api/auth/get-session` itself |
| `Bun.env` in shared code | Packages read env through one helper that is safe in the browser | Extend the `Bun` stub |
| Off switch | None: `@fast/auth` is opt-in by installing it | |

## Functional requirements

**FR1** The components render and work in the browser with `createAuthClient()`; the client bundle
contains no auth secret and no Better Auth server code.
**FR2** `auth.getSession(request)` returns the session or null; the provided middleware fills
`ctx.session` so `requireAuth()` works on file routes.
**FR3** With PRD-68 and PRD-88 in, email and password sign-up, sign-in and sign-out work end to end on
`fast dev` and `fast start` with no Elysia dependency.
**FR4** The auth docs match the real API.

## Testing

- Unit: `createAuthClient` in a browser environment; `getSession`; the middleware.
- A bundle check that the client output has no secret or server code.
- e2e in the fixture app: sign-up, sign-in, a guarded page, sign-out, in dev and production.
