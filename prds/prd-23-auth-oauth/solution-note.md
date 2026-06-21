# Solution Note — PRD-23: Auth OAuth + Guards

**Type:** feature
**Services:** `@fast/auth` (+ a type touch in `@fast/core` if needed)
**Date:** 2026-06-16

## Problem Statement

Fast Auth (PRD-22) currently supports only email/password via Better Auth. PRD-23
adds social OAuth, passwordless (magic link, OTP), declarative route guards, and a
user-model extension mechanism so apps can protect pages and store custom user
fields (role/plan/companyId).

## Proposed Solution

**Configure Better Auth's built-in plugins behind Fast provider factories** (your
decision) rather than hand-rolling routes/token storage. Better Auth v1.5.6 already
ships `social-providers`, `plugins/magic-link`, and `plugins/email-otp`, and mounts
all endpoints under the existing `/auth/*` wildcard (`create-auth.ts:125`). So the
work is: extend the provider union, map providers into the `betterAuth({...})` config
in `initBetterAuth`, build the guards, and add the custom-fields mechanism.

### 1. OAuth / social providers
Provider factories returning a discriminated `AuthProvider`:
```ts
google({ clientId, clientSecret, scopes? })  // + github, discord, twitter, apple, microsoft
```
`initBetterAuth` collects these into `betterAuth({ socialProviders: { google: {...}, ... } })`.
Redirect URIs resolve from `Bun.env.APP_URL + /auth/callback/:provider` (Better Auth
default). Endpoints (`/auth/sign-in/social`, `/auth/callback/:provider`) auto-register.

### 2. Magic link & OTP
`magicLink({ sendMagicLink })` and `otp({ via, sendOTP })` factories map to Better
Auth's `magicLink()` and `emailOTP()` plugins (added to `betterAuth({ plugins: [...] })`).
The send callbacks receive `(email, url|code)`; transport (email/SMS) is caller-supplied
(no-op default in tests). Better Auth owns token generation, 15-min expiry, single-use,
6-digit codes, and attempt limits — we don't reimplement them.

### 3. Route guards (Elysia before-handlers)
`auth.required`, `auth.guest`, `auth.role(role)`, `auth.plan(plan)` exposed on the
AuthInstance. Each is a before-handler reading `ctx.session` / `ctx.user`:

| Guard | Behaviour |
|---|---|
| `auth.required` | no session → 302 `/login?redirect_to=<path>` |
| `auth.guest` | session present → 302 `/dashboard` |
| `auth.role(r)` | `user.role !== r` → 401 |
| `auth.plan(p)` | `user.plan !== p` → 402 |

Redirect targets configurable via `createAuth({ pages: { login, dashboard } })`
(defaults `/login`, `/dashboard`). They return a `Response` (redirect/401/402) or
`undefined` to proceed — usable in Elysia `beforeHandle`. (Note: Fast's existing
`GuardFn` only models redirects, so role/plan's 401/402 require the before-handler
shape — consistent with prd.json.)

### 4. User-model extension
`createAuth({ user: { fields: { role: column.text()...,  plan, companyId } } })`.
Custom fields are:
- merged into the drizzle `user` table at `createAuth()` time,
- added to Better Auth's `user.additionalFields` so it reads/writes them,
- reflected in `migrateAuth` so columns exist on startup,
- surfaced on the `AuthUser` type via a generic param.

### Why this approach
Leverages a dependency we already pay for; far less code and bug surface; matches the
existing `createAuth`/Better Auth architecture; keeps the genuinely Fast-specific value
(guards, fields API) first-class and fully testable.

## Scope

### In Scope
- Provider factories: `google/github/discord/twitter/apple/microsoft`, `magicLink`, `otp`
- Mapping providers into `initBetterAuth` (socialProviders + plugins)
- Four guards as before-handlers + configurable redirect targets
- `user.fields` custom-field mechanism (schema + migration + Better Auth additionalFields + type)
- Tests: provider config validation, route registration (not 404), guard behaviour (mock ctx), custom-field persistence
- Update `prd.json` to the Better-Auth-backed approach

### Out of Scope (documented)
- Live OAuth round-trips with real provider credentials; real email/SMS delivery
- Concrete SMS transport (interface/callback only)
- Auth UI components (PRD-24)
- Deep mocking of Better Auth callback internals (per your scope decision)

## Files & Components Affected

| File | Change | Reason |
|---|---|---|
| `packages/auth/src/types.ts` | Modify | Extend `AuthProvider` union (OAuth/magicLink/otp); add `pages`, `user.fields` to config; generic `AuthUser` |
| `packages/auth/src/providers.ts` | Modify | Add provider factories |
| `packages/auth/src/guards.ts` | Add | Four before-handler guards + factory |
| `packages/auth/src/create-auth.ts` | Modify | Map providers into betterAuth(); merge custom fields; expose guards |
| `packages/auth/src/schema.ts` | Modify | Allow custom columns merged into `user` |
| `packages/auth/src/migrate.ts` | Modify | Emit custom columns |
| `packages/auth/src/index.ts` | Modify | Export new factories + guards + types |
| `packages/auth/package.json` | Maybe | Bump `better-auth` pin `^1.5.3` → `^1.5.6` (plugins) |
| `packages/auth/tests/*` | Add | providers, guards, custom-fields tests |

## Edge Cases & Risks
- **Custom fields in 3 places** (drizzle schema + migration + Better Auth `additionalFields`) must stay in sync — single source: the `user.fields` config drives all three.
- **Guard session/user population**: guards read `ctx.session`/`ctx.user`; real requests rely on Better Auth session + `deriveUser`. Tests use mock contexts. Wiring `deriveUser` ahead of guards in the request pipeline is the integration point (documented; not a blocker for guard logic).
- **`redirect_to` preservation** and not redirect-looping on `/login` itself.
- **better-auth version**: confirm `^1.5.6` plugin import paths resolve.

## Dependencies
- No NEW packages (Better Auth, drizzle adapter already present). Possible version-pin bump only.

## Testing Strategy
TDD with the existing fixture pattern (`:memory:` sqlite + `new Elysia({aot:false}).use(auth.plugin)`, `appFetch`):
1. **Providers**: factories return correct config; `initBetterAuth` wires social/plugins; OAuth + magic-link + OTP routes register (not 404).
2. **Guards**: call each guard with mock contexts → assert redirect Location / 401 / 402 / pass-through + `redirect_to`.
3. **Custom fields**: `user.fields` persists role/plan on sign-up and appears in session response; migration adds columns.

Gates: `bun test` green + `bun check` clean.

## Open Questions
1. **`pages` config naming** — OK to add `createAuth({ pages: { login, dashboard } })` for guard redirect targets (defaults `/login`, `/dashboard`)? *(rec: yes)*
2. **better-auth pin bump** — OK to bump `^1.5.3` → `^1.5.6` in package.json so plugin import paths are guaranteed? *(rec: yes; 1.5.6 already installed)*
3. **Guard exposure** — attach guards directly to the instance (`auth.required`) per the SPEC, vs namespaced (`auth.guards.required`)? *(rec: direct, matches SPEC)*
