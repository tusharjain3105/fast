# PRD-23: Auth OAuth + Guards

## Overview

Extends Fast Auth with OAuth social providers (Google, GitHub, Discord, Twitter, Apple, Microsoft), magic link, and OTP authentication. Route guards (`auth.required`, `auth.guest`, `auth.role`, `auth.plan`) integrate with Fast routing to protect pages declaratively in the route config.

## Goals

- Social login with minimal per-provider configuration (just clientId + clientSecret)
- Passwordless login via magic link and OTP
- Declarative route protection without boilerplate middleware
- Extensible user model via custom field definitions

## API Surface

### OAuth Providers

```ts
import { google, github, discord, twitter, apple, microsoft } from 'fast/auth'

const auth = createAuth({
  providers: [
    google({ clientId: Bun.env.GOOGLE_CLIENT_ID, clientSecret: Bun.env.GOOGLE_CLIENT_SECRET }),
    github({ clientId: Bun.env.GITHUB_CLIENT_ID, clientSecret: Bun.env.GITHUB_CLIENT_SECRET }),
  ],
})
```

Auto-registered routes:
- `GET /auth/oauth/:provider` — redirect to provider
- `GET /auth/callback/:provider` — handle callback, create session

### Magic Link

```ts
import { magicLink } from 'fast/auth'

const auth = createAuth({
  providers: [magicLink({ mailer })],
})
```

- `POST /auth/magic-link/send` — send tokenized link to email
- `GET /auth/magic-link/verify?token=...` — exchange token for session

### OTP

```ts
import { otp } from 'fast/auth'

const auth = createAuth({
  providers: [otp({ via: 'email', mailer })],
})
```

- `POST /auth/otp/send` — generate 6-digit code and send via email or SMS
- `POST /auth/otp/verify` — validate code and create session

### Route Guards

```ts
// In route config or page.tsx export:
export const guard = auth.required
export const guard = auth.guest
export const guard = auth.role('admin')
export const guard = auth.plan('pro')
```

| Guard             | Behaviour                                   |
|-------------------|---------------------------------------------|
| auth.required     | Redirect to /login if no active session     |
| auth.guest        | Redirect to /dashboard if session exists    |
| auth.role(role)   | 401 if user.role !== role                   |
| auth.plan(plan)   | 402 if user.plan !== plan                   |

### User Model Extension

```ts
const auth = createAuth({
  user: {
    fields: {
      role: text('role').default('user'),
      plan: text('plan').default('free'),
      companyId: text('company_id'),
    },
  },
})
```

## Constraints

- OAuth redirect URIs must be read from `Bun.env.APP_URL` + `/auth/callback/:provider`
- OTP codes expire after 10 minutes; max 3 attempts before invalidation
- Magic link tokens expire after 15 minutes; single-use
- `auth.role` and `auth.plan` guards require user model extension with the corresponding field
- Guard redirects must preserve the original `?redirect_to` parameter

## Out of Scope

- SMS OTP provider implementation (interface defined, SMS transport pluggable)
- SAML/SSO enterprise providers
- Multi-factor authentication combining providers
