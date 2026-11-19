# PRD - PRD-98: create-fast's auth option uses @fast/auth

**Type:** feature
**Services:** `create-fast`, docs
**Depends on:** PRD-97 (done), PRD-68, PRD-88 and PRD-100 (`@fast/auth` does not yet run on Fast's own server; found while building this PRD)
**Approved:** 2026-10-11 (PM, on the user's delegation; raised by the user)

## Overview

The user built an app with `create-fast` and found no `@fast/auth`, although the docs and the field
guide show it. `@fast/auth` is built and released (`fast-auth-0.2.2.tgz`), but no template or
starter uses it: the "protected /admin area" option is a plain-cookie middleware demo
(`packages/create-fast/templates/auth/`), and the blog starter rolls its own signup on
`@fast/session`. Templates import only `@fast/core`, `@fast/core/server` and `@fast/session`.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| What the auth option gives | Email and password sign-up and sign-in through `@fast/auth`, its sign-in components, and a guard on `/admin` | Keep the cookie demo |
| Database | Choosing auth also turns on the SQLite option, since `@fast/auth` stores users | Ask separately |
| Secrets | `.env.example` names the auth secret, and the README says how to make one. PRD-129 FR5 owns `.env.example` and `env.ts` for the auth option; this PRD uses what it writes | |
| Off switch | The option stays opt-in (default off) | |

## Functional requirements

**FR1** Choosing auth adds `@fast/auth` and `@fast/session`, a working sign-up, sign-in and sign-out,
and a guarded `/admin`.
**FR2** `verify:scaffold` covers the auth combination end to end in a browser, in dev and after build.
**FR3** The docs and the field guide say which packages each template includes.
