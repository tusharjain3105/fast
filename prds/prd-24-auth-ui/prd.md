# PRD — PRD-24: Auth UI Components

**Type:** feature
**Services:** `@fast/auth`
**Approved:** 2026-06-17

## Overview

Pre-built, unstyled auth UI components in `@fast/auth`, authored in `.tsx` with
Fast's custom JSX factory (`jsxImportSource: "@fast/core"`, configured at the root
tsconfig and inherited by the package). Components use Fast's `form()` primitive,
the reactive `auth` state, and `navigate()`, and call the real Better Auth routes
wired in PRD-23. Components adapt to configured providers and own no visual styling
beyond `class`/`style`/slot-class hooks.

## Functional Requirements

1. `createAuth()` registers a module-level active instance and exposes `auth.providers`; components read the active instance (optional `auth` prop override) and render only configured providers.
2. `SignIn` — email/password (`form()`) → `POST /auth/sign-in/email`; OAuth buttons; sets auth state + `navigate(redirectTo)` on success; inline errors; loading state.
3. `SignUp` — email/password/confirm (match validation) → `POST /auth/sign-up/email`; "check your email" state when verification is required, else navigate.
4. `OAuthButtons` — one button per configured provider; click → `POST /auth/sign-in/social { provider, callbackURL }` → redirect to returned `url`; per-button loading.
5. `UserMenu` (+ `UserAvatar`/`UserName`/`SignOutButton`) — reactive to `auth.user`; hidden when signed out; `SignOutButton` → `POST /auth/sign-out`, clears state, navigates; sub-components work standalone.
6. `MagicLinkForm` → `POST /auth/sign-in/magic-link` with confirmation state.
7. `OTPForm` — step 1 `POST /auth/email-otp/send-verification-otp`, step 2 `POST /auth/sign-in/email-otp`; client-side attempt counter, lock after 3 failures.

## Non-Functional Requirements

- **Reactivity without the compiler:** reactive reads wrapped in `compute()`/`<Show>` so components update correctly when unit-tested in isolation (no PRD-04 transform).
- **Accessibility:** native controls, ARIA labels, keyboard-navigable; errors inline (never `alert()`).
- **Styling:** `class`/`style` on root + `labelClass`/`inputClass`/`buttonClass`/`errorClass` slot hooks.

## Implementation Plan (Service: @fast/auth)
0. Active-auth registry (`active-auth.ts`) + `auth.providers`; register in `createAuth()`.
1. `SignIn.tsx` · 2. `SignUp.tsx` · 3. `OAuthButtons.tsx` · 4. `UserMenu.tsx` (+ subs) · 5. `MagicLinkForm.tsx` + `OTPForm.tsx`.
6. Export from `index.ts`; add `@happy-dom/global-registrator` devDep if needed.

## Testing Plan

Strict TDD. happy-dom + `_setSSR(false)` + mocked `globalThis.fetch`:
- Provider filtering renders only configured options.
- Each submit calls the correct Better Auth route with the right body.
- Inline error display; loading during pending; verify-vs-redirect (SignUp).
- OAuthButtons: posts `/auth/sign-in/social` per provider; returned `url` redirected.
- UserMenu hidden when signed out; sub-components render user data; sign-out clears state.
- MagicLinkForm confirmation; OTPForm step transition + 3-attempt lockout.

## Success Criteria
- [ ] Components render only configured providers
- [ ] Submissions hit the correct Better Auth routes; errors shown inline; loading states present
- [ ] UserMenu reacts to `auth.user`; sign-out clears state
- [ ] OTP lockout + magic-link confirmation states work
- [ ] Exported from `@fast/auth`; `bun check` clean; full `bun test` green
- [ ] `SPEC.md`/`prd.json` route references corrected; `prds/INDEX.md` updated

## Out of Scope
- Styled themes; `<ForgotPassword>` standalone; email-template config
- Real OAuth provider round-trips (asserted at the fetch/redirect boundary)
- Playwright/browser E2E
