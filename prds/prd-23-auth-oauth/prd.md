# PRD — PRD-23: Auth OAuth + Guards

**Type:** feature
**Services:** `@fast/auth`
**Approved:** 2026-06-16

## Overview

Extend Fast Auth with social OAuth, passwordless (magic link, OTP), declarative
route guards, and a user-model extension mechanism — by configuring Better Auth's
built-in plugins behind Fast provider factories. Endpoints register automatically
via the existing `/auth/*` wildcard; the Fast-specific value (guards, custom-fields
API) is first-class and fully tested.

## Functional Requirements

1. Provider factories `google/github/discord/twitter/apple/microsoft` accept `clientId`/`clientSecret` and register social sign-in + `/auth/callback/:provider`.
2. `magicLink({ sendMagicLink })` and `otp({ via, sendOTP })` register Better Auth's magic-link / email-OTP routes; token lifecycle owned by Better Auth.
3. Guards on the instance: `auth.required` (302 `/login?redirect_to=<path>`), `auth.guest` (302 `/dashboard`), `auth.role(r)` (401), `auth.plan(p)` (402); redirect targets configurable via `pages`.
4. `createAuth({ user: { fields } })` merges custom columns into the user table, migration, Better Auth `additionalFields`, and the `AuthUser` type.
5. All new factories, guards, and types exported from `@fast/auth`.

## Non-Functional Requirements

- **Security:** secrets only from env/config; guards fail closed (no session → blocked); no token logic reimplemented (delegated to Better Auth).
- **Reliability:** custom fields driven from one source of truth to keep schema/migration/Better-Auth in sync.
- **Compatibility:** no regression to PRD-22 email/password flows.

## Implementation Plan

### Service: @fast/auth
1. Bump `better-auth` `^1.5.3`→`^1.5.6`; extend `AuthProvider` union (OAuth/magicLink/otp).
2. Provider factories in `providers.ts`.
3. Map providers into `initBetterAuth` (`socialProviders` + `plugins: [magicLink(), emailOTP()]`).
4. `guards.ts` — four before-handlers + `pages` config; expose on `AuthInstance`.
5. `user.fields` mechanism across `types.ts` / `create-auth.ts` / `schema.ts` / `migrate.ts`.
6. Export everything from `index.ts`.

## Testing Plan

### Unit / Integration (@fast/auth, strict TDD — `:memory:` sqlite + Elysia `aot:false`)
- **Providers**: factory output shape; OAuth + magic-link + OTP routes register (not 404); send callbacks invoked.
- **Guards**: mock contexts → redirect Location / 401 / 402 / pass-through / `redirect_to`.
- **Custom fields**: persist on sign-up, returned in session response, migration emits columns.
- **Integration**: one app with OAuth + magicLink + otp + custom-fields config — all routes register, config validates.

## Success Criteria
- [ ] All provider factories register their Better Auth routes
- [ ] Four guards return correct redirect/status + preserve `redirect_to`
- [ ] Custom user fields persist and are typed
- [ ] New symbols exported from `@fast/auth`
- [ ] `bun check` clean; full `bun test` suite green (no regressions)
- [ ] `prds/INDEX.md` updated

## Notes

- **Dev transport for magic link / OTP**: the `sendMagicLink` / `sendOTP` callbacks are optional. When omitted in non-production (`NODE_ENV !== "production"`), the link/code is logged to the console (simulated delivery for local testing). When omitted in production, `createAuth()` throws a `ConfigError` so delivery never silently fails.
- **better-auth version**: 1.5.3 (installed) already exports the social-providers / magic-link / email-otp plugins, so no version bump was required.

## Out of Scope
- Live OAuth round-trips with real credentials; real email/SMS delivery
- Concrete SMS transport (callback interface only)
- Auth UI components (PRD-24)
- Deep mocking of Better Auth callback internals
