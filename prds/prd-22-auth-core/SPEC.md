# PRD-22: Authentication Core

## Overview

Fast Auth wraps Better Auth to provide a fully integrated authentication system. `createAuth()` accepts provider configuration and returns auto-generated Elysia routes, reactive auth state accessible in components, and automatic database schema migration for required tables. Email/password with verification and password reset is the baseline provider.

## Goals

- Zero-boilerplate authentication integrated with Fast routing and reactivity
- Automatic route registration — no manual `app.post('/auth/...')` calls
- Reactive auth state that updates components on sign-in/out without page reload
- Database schema managed automatically — no manual migration for auth tables
- Email/password baseline that works without additional packages

## API Surface

### createAuth()

```ts
import { createAuth } from 'fast/auth'

export const auth = createAuth({
  providers: [emailPassword({ verification: true, resetPassword: true })],
  session: { adapter: 'cookie', secret: Bun.env.AUTH_SECRET },
  callbacks: {
    onSignIn: async (user) => { /* ... */ },
    onSignOut: async (user) => { /* ... */ },
  },
})

// Elysia plugin
app.use(auth.plugin)
```

### Reactive State

```ts
import { auth } from '~/db/auth'

// In components:
const user = auth.user       // store<User | null>
const session = auth.session // store<Session | null>
const signedIn = auth.signedIn  // compute<boolean>
const loading = auth.loading    // state<boolean>
```

### Auto-Registered Endpoints

| Method | Path                    | Description              |
|--------|-------------------------|--------------------------|
| POST   | /auth/sign-up/email     | Register with email/pass |
| POST   | /auth/sign-in/email     | Sign in with email/pass  |
| POST   | /auth/sign-out          | Clear session            |
| GET    | /auth/session           | Get current session      |
| POST   | /auth/verify-email      | Verify email token       |
| POST   | /auth/reset-password    | Initiate reset           |
| POST   | /auth/reset-password/confirm | Confirm with token  |

### Database Tables (auto-created)

- `auth_users` — id, email, emailVerified, passwordHash, createdAt, updatedAt
- `auth_sessions` — id, userId, expiresAt, createdAt
- `auth_accounts` — id, userId, provider, providerAccountId
- `auth_verifications` — id, identifier, token, expiresAt

## Constraints

- `createAuth()` must validate that `AUTH_SECRET` is present before registering routes
- Email verification links expire after 24 hours
- Password reset tokens expire after 1 hour
- Passwords hashed with bcrypt (cost factor 12) via Better Auth defaults
- `auth.user` and `auth.session` are `null` on the server (client-only reactive state)

## Out of Scope

- OAuth providers (PRD-23)
- Magic link and OTP (PRD-23)
- Route guards (PRD-23)
- Custom user fields (PRD-23)
