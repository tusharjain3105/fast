# PRD - PRD-129: Environment variables are typed, checked at startup and documented in .env.example

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `@fast/compiler`, `create-fast`, docs
**Depends on:** PRD-126 (the config validator's error style)
**Approved:** 2026-10-18 (the user picked ".env.example and env validation"; details decided by the PM under the 2026-10-11 delegation)

## Overview

Fast has no story for environment variables. Bun loads `.env` files, and app code reads
`process.env.X` as `string | undefined` with no check. The CLI itself reads only `PORT`
(`packages/cli/src/index.ts`). A missing `DATABASE_URL` surfaces as a crash on the first
request that needs it, in production. No template ships a `.env.example`, so a new
teammate learns which variables exist by reading code. Nothing stops a server secret from
being read in a component and shipped to the browser.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Wanted | Yes: `.env.example` and validation in new-app defaults (user, 2026-10-18) | Leave to the developer |
| Where variables are declared | `env.ts` at the app root: `export const env = defineEnv({ server: {...}, client: {...} })` from `@fast/core/env`. App code imports `env` from it (PM, 2026-10-18; user approved 2026-10-18) | A key in `fast.config.ts`; reading `process.env` directly |
| Validators | Built-in `string()`, `number()`, `boolean()`, `url()`, `oneOf([...])`, each with `.optional()` and `.default(v)`; any Standard Schema validator (zod, valibot) is accepted too, matching PRD-71 (PM, 2026-10-18; user approved 2026-10-18) | Zod only; strings only |
| When it is checked | At `fast dev` and `fast start` startup, before any route loads. All problems are listed at once, then the process exits 1 (PM, 2026-10-18; user approved 2026-10-18) | On first read |
| Client variables | Only `client` keys reach the browser, inlined at build. Each must start with `PUBLIC_`. Importing a `server` key in code that ships to the browser fails the build, naming the file and key (PM, 2026-10-18; user approved 2026-10-18) | Expose everything; a runtime check only |
| `.env.example` | `fast env example` writes it from `env.ts`: each key, commented with its type and whether it is required, with no values. create-fast writes one (PM, 2026-10-18; user approved 2026-10-18) | Hand-maintained |
| Off switch | Opt-in: with no `env.ts`, nothing is checked or inlined, and `process.env` works as today | None |

## The shape

```ts
// env.ts
import { defineEnv, number, string, url } from "@fast/core/env";

export const env = defineEnv({
  server: {
    DATABASE_URL: url(),
    SESSION_SECRET: string(),
    PORT: number().default(3000),
  },
  client: {
    PUBLIC_API_URL: url().optional(),
  },
});
```

```
$ fast start
Environment is not valid (env.ts):
  DATABASE_URL     missing, expected a URL
  SESSION_SECRET   missing, expected a string
Set them in .env or the process environment. See .env.example.
```

## Functional requirements

**FR1 defineEnv.** Returns a frozen object typed from the schema: `env.PORT` is `number`,
`env.PUBLIC_API_URL` is `string | undefined`. Values come from `process.env`, coerced
and validated.

**FR2 Startup check.** `fast dev` and `fast start` load `env.ts` before any route and list
every invalid or missing key with what was expected, then exit 1. In dev, editing `.env`
or `env.ts` re-runs the check and shows the result in the error overlay instead of
exiting.

**FR3 Client boundary.** `client` keys must start with `PUBLIC_` (checked at load). The
compiler inlines `env.PUBLIC_*` in client bundles. A client-bound module that reads a
`server` key fails the build and dev compile with the file, line and key.

Pages run on both sides, so the rule is about where the read happens: reads inside a
`loader`, a route handler, an `rpc()` body or `_middleware` are server-only and allowed;
a read in a component body or a client-only module is the error. In the browser, `env`
holds only `client` keys.

**FR4 .env.example.** `fast env example` writes the file; `--check` exits 1 when the file
on disk is out of date, for CI.

**FR5 Scaffold.** Every create-fast combination writes an `env.ts` with the variables its
options need (the db option adds `DATABASE_URL`, the auth option `SESSION_SECRET`), a
matching `.env.example`, and `.env` in `.gitignore`.

## Testing

- Unit: each validator, coercion, defaults, optional, Standard Schema adapters, the frozen typed result.
- CLI: the startup listing and exit code, the dev overlay, `fast env example` and `--check`.
- Compiler: inlining of `PUBLIC_` keys; the build error for a server key in client code.
- `verify:scaffold` for every combination.

## Migration

- New docs page "Environment variables"; `PRODUCT.md`.
- The db and auth templates and starters move their `process.env` reads to `env`.

## Out of scope

- Secret managers and fetching secrets at runtime.
- Per-environment `.env.production` precedence beyond what Bun already does.
