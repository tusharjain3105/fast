# PRD-30: Fast Studio — Database (reimagined)

## Overview

The Database panel gives full database visibility from inside Studio: a schema view with
live row counts and real foreign-key relationships, migration history with one-click
apply/rollback, a SQL query runner with timing, and a seed runner — all served
same-origin under `/__studio/api/db/*` on the existing dev server (consistent with
PRD-28/29; no second port, no separate Elysia app).

Most of the machinery already exists in `packages/cli/src/db.ts` (`dbMigrate`,
`dbRollback`, `dbSeed`, `getAppliedMigrations`, `applySchema`) and the core DB instance
(`@fast/core` `createDb` → `{ _db: bun:sqlite Database, _config: { url, schema } }`). This
PRD is mostly a thin introspection + endpoint + UI layer over them, plus real schema
relationships read from SQLite via `PRAGMA foreign_key_list`.

## Architecture

```
GET  /__studio/api/db            → { available, adapter, url } (or { available: false })
GET  /__studio/api/db/schema     → tables (columns, pk/unique flags, row count) + FK edges
GET  /__studio/api/db/migrations → migration files with applied | pending status
POST /__studio/api/db/query      → run SQL (SELECT/PRAGMA only unless dangerousWrite)
POST /__studio/api/db/migrate    → apply pending migrations
POST /__studio/api/db/rollback   → roll back the most recently applied migration
POST /__studio/api/db/seed       → run db/seed.ts (optional reset)
```

The dev server supplies these by lazily importing the user's `db/index.ts` (the same way
`db:push`/`db:seed` do) and pointing migration/seed helpers at `db/migrations` /
`db/seed.ts`. When the project has no `db/index.ts`, every endpoint reports
`{ available: false }` and the panel shows an empty state.

## Features

### Schema view
- Tables from `_config.schema`: each column with type and `pk` / `notNull` / `unique` flags
- Live row counts (`SELECT COUNT(*)` per table)
- Real foreign-key relationships read from `PRAGMA foreign_key_list(<table>)` — drawn as
  edges between tables
- Internal tables (`_migrations`, `sqlite_*`) are excluded

### Migration history
- Lists `db/migrations/*.sql` (excluding `.down.sql`), each marked `applied` (with the
  recorded timestamp from the `_migrations` table) or `pending`
- "Apply pending" → `dbMigrate`; "Rollback last" → `dbRollback` (disabled when nothing is
  applied, or when the last applied migration has no `.down.sql`)

### Query runner
- Textarea for raw SQL; runs against the live DB and returns columns + rows
- Execution time in ms; a slow-query flag when it exceeds 100 ms
- **Read-only by default**: statements other than `SELECT`/`PRAGMA`/`EXPLAIN` are rejected
  unless the request carries `dangerousWrite: true` (a UI toggle)
- Last N queries kept in the panel's client state (not persisted)

### Seed runner
- Enabled only when `db/seed.ts` exists
- "Run seed" and "Reset + seed" → `dbSeed({ reset })`; streams the result/errors back

### DB Viewer (Drizzle Studio)
- A button that launches `drizzle-kit studio` on demand via the existing `dbStudio` helper
  and links out to it (not embedded; launched lazily to avoid idle resource use)

## Constraints
- Query runner rejects non-read statements unless `dangerousWrite: true`.
- Rollback is disabled when there are no applied migrations or no matching `.down.sql`.
- Seed runner is disabled (with a tooltip) when `db/seed.ts` is absent.
- All endpoints degrade gracefully to an empty state when no database is configured.
- Dev-only, same-origin, no auth — identical posture to PRD-28/29.

## Out of scope
- Multi-database switching, query plan (`EXPLAIN`) analysis, table data export
  (Drizzle Studio covers browsing/editing), Postgres/MySQL introspection (SQLite first —
  the core `createDb` is SQLite-backed).
