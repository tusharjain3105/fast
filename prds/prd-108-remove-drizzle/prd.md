# PRD - PRD-108: Remove Drizzle from Fast

**Type:** removal (breaking; Fast has no users yet, so no deprecation period)
**Services:** `@fast/db` (deleted), `@fast/auth`, `@fast/session`, `@fast/cli`, `@fast/core` (comments),
docs, website, `create-fast` tests
**Depends on:** nothing. It overlaps PRD-100 (auth on Fast's server), which must build on the
result.
**Approved:** 2026-10-14 by the user: "Remove drizzle completely. If one needs it, he can just
download. No need to force."

## Overview

Fast ships `@fast/db`, a Drizzle re-export with SQLite and Postgres adapters, and the docs call it
"the supported layer". Drizzle also reaches into `@fast/auth` (Better Auth's Drizzle adapter, a
Drizzle schema for the auth tables), `@fast/session` (its database adapter takes a Drizzle
instance) and the CLI (`fast db:studio` runs `drizzle-kit studio`, and dev aliases
`/@fast/db`). This conflicts with Fast's "nothing forced" rule: an ORM choice belongs to the app.

Fast's own database layer stays: `createDb` from `@fast/core/server` on `bun:sqlite`, with
`db:migrate`, `db:rollback`, `db:seed` and the Studio database panel. An app that wants Drizzle
(or Kysely or Prisma) installs it itself and works as with any library.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| `@fast/db` | Deleted: the package, its tests, its docs and every `workspace:*` dependency on it | Keep as optional |
| `@fast/auth` storage | Better Auth's built-in `bun:sqlite` support (it accepts a `Database` directly and migrates with its own tooling), not the Drizzle adapter. The auth table schema moves to Better Auth's own definitions. This lands together with PRD-100's rework | Keep the Drizzle adapter as an internal dependency |
| `@fast/session` database adapter | Takes a `bun:sqlite` `Database` or the handle from `createDb` | A Drizzle instance |
| `fast db:studio` | Removed. The Studio database panel (`/__studio`) is the one database UI | Keep `drizzle-kit studio` |
| Postgres | Out of the box support goes with `@fast/db`. Apps bring their own client (`Bun.sql` or any driver). A first-party Postgres option for `createDb` can come later as its own PRD | Keep the Postgres adapter |
| Caching direction | Automatic table tags (ROADMAP-launch, rendering and caching) were planned on `@fast/db`. They move to Fast's own `createDb`, whose query surface must know the tables a query reads. Raw SQL and third-party ORMs use `revalidate.table()` by hand, as already decided for outside writes | Drop automatic table tags |
| Guard | A test fails if any `packages/*/src` file or `packages/*/package.json` mentions `drizzle` or `@fast/db` | None |

## Functional requirements

**FR1** `packages/db` is gone, nothing in `packages/`, `apps/`, `bench/` or templates depends on
`@fast/db` or `drizzle-orm`/`drizzle-kit`, and the guard test enforces it.
**FR2** `@fast/auth` works without Drizzle on `bun:sqlite`: its tests pass, and its tables are
created on first use as before.
**FR3** `@fast/session`'s database adapter works with a `bun:sqlite` `Database` and with
`createDb`'s handle.
**FR4** `fast db:studio` is removed from the CLI and its help. `db:push`, `db:migrate`,
`db:rollback` and `db:seed` (with `--reset`) keep working.
**FR5** Docs: `docs/data/database.mdx` documents `createDb` as Fast's layer and has one short
section, "Using an ORM", showing Drizzle installed by the app. The website, the docs README, the
CLI page and the server-client boundary page no longer mention `@fast/db`.

## Testing

- The guard test (FR1).
- `@fast/auth` and `@fast/session` suites on `bun:sqlite`.
- CLI tests for the remaining `db:*` commands and that `db:studio` is unknown.
- All e2e configs and `verify:scaffold`.
