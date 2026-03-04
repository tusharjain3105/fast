# PRD-24: Auth UI Components

## Overview

Fast provides pre-built, minimally styled auth UI components that work out of the box and can be fully customised. Components use Fast's own `form()` primitive internally and call the auto-generated auth routes from PRD-22 and PRD-23. All components are unstyled by default with `class` and `style` props for custom styling.

## Goals

- Drop-in auth UI requiring zero configuration beyond `createAuth()`
- Components adapt automatically to configured providers (only render enabled options)
- Unstyled by default — developers own the visual design
- Built on `form()` primitive for consistent validation and error handling
- Accessible: correct ARIA roles, labels, and keyboard navigation

## Component Reference

### \<SignIn />

```tsx
<SignIn
  providers={['email', 'google', 'github']}
  redirectTo="/dashboard"
  class="my-sign-in"
/>
```

Renders email/password form and provider buttons based on `providers` array. On success, redirects to `redirectTo`.

### \<SignUp />

```tsx
<SignUp
  providers={['email', 'google']}
  redirectTo="/onboarding"
  requireEmailVerification={true}
/>
```

Renders registration form. Shows "check your email" state after submission when verification is required.

### \<OAuthButtons />

```tsx
<OAuthButtons providers={['google', 'github', 'discord']} />
```

Renders a button per provider. Each button initiates the OAuth redirect to `/auth/oauth/:provider`.

### \<UserMenu />

```tsx
<UserMenu>
  <UserAvatar />
  <UserName />
  <SignOutButton redirectTo="/login" />
</UserMenu>
```

Composable menu using `auth.user` reactive state. Hidden when `auth.signedIn` is false.

### \<MagicLinkForm />

```tsx
<MagicLinkForm redirectTo="/dashboard" />
```

Single email field form. Calls `POST /auth/magic-link/send`. Shows "check your email" confirmation state.

### \<OTPForm />

```tsx
<OTPForm via="email" redirectTo="/dashboard" />
```

Two-step form: step 1 collects email (or phone for SMS), calls `/auth/otp/send`; step 2 collects 6-digit code, calls `/auth/otp/verify`.

## Styling API

All components accept:
- `class` — applied to the root element
- `style` — applied to the root element
- Named slot props (`labelClass`, `inputClass`, `buttonClass`, `errorClass`) for internal element targeting

## Constraints

- Components must not render providers that are not configured in `createAuth()`
- `<UserMenu>` sub-components must work independently (e.g., `<UserAvatar>` alone)
- All form submissions must show loading state during pending requests
- All error responses from auth routes must be displayed inline (not alert())
- Components must be accessible: keyboard navigable, correct ARIA attributes

## Out of Scope

- Pre-built styled themes (theming is user responsibility)
- `<ForgotPassword>` standalone component (password reset is part of `<SignIn>` flow)
- Email template customisation (handled in mailer config)
