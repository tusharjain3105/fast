# Solution Note — PRD-24: Auth UI Components

**Type:** feature
**Services:** `@fast/auth` (uses `@fast/core` DOM/form/router)
**Date:** 2026-06-16

## Problem Statement

Provide drop-in, unstyled auth UI components — `SignIn`, `SignUp`, `OAuthButtons`,
`UserMenu` (+ `UserAvatar`/`UserName`/`SignOutButton`), `MagicLinkForm`, `OTPForm`
— built on Fast's own `h()`, `form()`, and reactive `auth` state, calling the auth
routes wired in PRD-22/PRD-23. Components adapt to configured providers and own no
visual styling beyond `class`/`style`/slot-class hooks.

## Key Findings That Shape The Design

1. **The SPEC's route paths are stale.** It was written before PRD-23 wired Better
   Auth, and references routes that don't exist. Components must call the **actual**
   Better Auth routes:

   | SPEC (stale) | Actual (Better Auth, PRD-23) |
   |---|---|
   | `GET /auth/oauth/:provider` | `POST /auth/sign-in/social` `{ provider, callbackURL }` → `{ url }`, then redirect |
   | `POST /auth/magic-link/send` | `POST /auth/sign-in/magic-link` `{ email, callbackURL }` |
   | `POST /auth/otp/send` | `POST /auth/email-otp/send-verification-otp` `{ email, type: "sign-in" }` |
   | `POST /auth/otp/verify` | `POST /auth/sign-in/email-otp` `{ email, otp }` |
   | `POST /auth/sign-in/email` | same ✓ |
   | `POST /auth/sign-up/email` | same ✓ |
   | `POST /auth/sign-out` | same ✓ |

2. **Components need the live `auth` instance** (its reactive `user`/`session`/
   `signedIn` and its configured provider list) to honour "zero config" + "only
   render enabled providers". `createAuth()` today neither exposes its providers nor
   registers globally. Proposed: `createAuth()` registers itself as the **active auth
   instance** (module-level `setActiveAuth`), and also exposes `auth.providers`
   (the configured provider id list). Components read the active instance, with an
   optional `auth` prop override. This keeps the SPEC's prop-free usage.

3. **Authoring in `h()` (no JSX) inside the library.** The `@fast/auth` package is
   plain `.ts`; adding JSX tooling there is avoidable. Components are implemented with
   `h(...)` calls directly (consumers can still write `<SignIn/>` in their JSX apps).
   Keeps the package build simple and tests straightforward.

4. **Testing is viable** via `@happy-dom/global-registrator` + `_setSSR(false)` (the
   core DOM-test pattern), with **global `fetch` mocked** to assert request URL/body
   and drive success/error branches. `navigate()`/OAuth redirect are stubbed/asserted.

## Proposed Solution

New `packages/auth/src/components/` (one file per component) built on `h()`,
`form()`, the active `auth` state, and `navigate()`.

- **SignIn** — `form()` email+password → `POST /auth/sign-in/email`; renders
  `OAuthButtons` for configured OAuth providers; filters `providers` prop to those
  actually configured; on success sets `auth.user/session` and `navigate(redirectTo)`;
  inline error from response; loading state from `f.submitting`.
- **SignUp** — email + password + confirm-password (match validation) →
  `POST /auth/sign-up/email`; if email verification configured, render a
  "check your email" state instead of navigating; else set state + navigate.
- **OAuthButtons** — one button per configured provider; click →
  `POST /auth/sign-in/social { provider, callbackURL: redirectTo }` → redirect to
  returned `url`; per-button loading; `class`/`labelClass`/`buttonClass`.
- **UserMenu** + **UserAvatar** / **UserName** / **SignOutButton** — `UserMenu`
  renders children only when `auth.signedIn`; sub-components read `auth.user`
  reactively and work standalone; `SignOutButton` → `POST /auth/sign-out`, clears
  `auth.user/session`, `navigate(redirectTo)`.
- **MagicLinkForm** — single email field → `POST /auth/sign-in/magic-link`;
  confirmation state on success.
- **OTPForm** — step 1 email → `POST /auth/email-otp/send-verification-otp`;
  step 2 6-digit code → `POST /auth/sign-in/email-otp`; client-side failed-attempt
  counter (shows remaining; locks UI after 3) since the server enforces its own limit.

All components: `class`/`style` on root; `labelClass`/`inputClass`/`buttonClass`/
`errorClass` slot hooks; ARIA labels + keyboard-navigable native controls; errors
shown inline (never `alert()`).

### Why this approach
Reuses Fast's own primitives (dogfooding `form()`/reactivity), matches the real auth
routes, and keeps components unstyled + provider-aware per the SPEC's intent.

## Scope

### In Scope
- The 6 components (+ 3 UserMenu sub-components) above, in `@fast/auth`
- `createAuth()` active-instance registration + `auth.providers` exposure
- Styling hooks, loading/error states, provider filtering, accessibility basics
- Component tests (happy-dom + fetch mock) + exports

### Out of Scope
- Pre-built styled themes; `<ForgotPassword>` standalone; email-template config (per SPEC)
- Real OAuth provider round-trips (asserted at the fetch/redirect boundary only)
- Playwright/browser E2E (unit-level DOM tests only, per "no browser until asked")

## Files & Components Affected

| File | Change |
|---|---|
| `packages/auth/src/components/sign-in.ts` … `otp-form.ts` (≈7 files) | Add components |
| `packages/auth/src/active-auth.ts` | Add `setActiveAuth`/`getActiveAuth` registry |
| `packages/auth/src/create-auth.ts` | Register active instance; expose `auth.providers` |
| `packages/auth/src/types.ts` | `providers` on `AuthInstance`; component prop types |
| `packages/auth/src/index.ts` | Export components |
| `packages/auth/package.json` | Add `@happy-dom/global-registrator` devDep if not resolvable |
| `packages/auth/tests/components/*.test.ts` | Component tests (happy-dom + fetch mock) |

## Edge Cases & Risks
- **Provider filtering**: render only the intersection of the `providers` prop and the
  configured providers; empty → render nothing (not an error).
- **`auth.user` shape vs API response**: Better Auth's session/user JSON must be mapped
  into `AuthUser`; tests assert on mocked responses.
- **OAuth redirect** isn't truly observable in happy-dom — assert the `POST
  /auth/sign-in/social` call + that the returned `url` is handed to the redirect
  (stub `window.location`/a small `redirect()` indirection for testability).
- **UserMenu reactivity**: must update when `auth.user` changes (use `Show`/reactive text).
- **Active-auth singleton** in tests: reset between tests to avoid leakage.

## Dependencies
- No new runtime deps. Possible devDep: `@happy-dom/global-registrator` for auth tests.

## Testing Strategy
TDD. happy-dom registered + `_setSSR(false)`; mock `globalThis.fetch` per test:
1. **SignIn/SignUp**: renders correct provider buttons (filtered); submit calls right
   endpoint with body; inline error on failure; loading during pending; verify-vs-redirect.
2. **OAuthButtons**: one button per configured provider; click posts to sign-in/social
   with provider; unconfigured providers filtered.
3. **UserMenu**: hidden when signed out; sub-components render user data; sign-out clears state.
4. **MagicLinkForm/OTPForm**: confirmation state; step transition; error display; 3-attempt lockout.

Gates: `bun test` green + `bun check` clean.

## Open Questions
1. **Active-auth registry** — OK to have `createAuth()` register a module-level active
   instance (with optional `auth` prop override on components) so usage stays prop-free
   per the SPEC? *(rec: yes)*
2. **Stale SPEC routes** — confirm components should target the **real Better Auth
   routes** (table above), treating the SPEC's paths as outdated. *(rec: yes)*
3. **Authoring in `h()`** (no JSX in the library package) — acceptable? *(rec: yes)*
