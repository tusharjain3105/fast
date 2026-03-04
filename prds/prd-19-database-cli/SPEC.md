# PRD-19: Database CLI

## Overview

The Fast CLI provides database management commands accessible via `bun fast db:*`. Commands cover the full development-to-production database workflow: schema push for development, migration generation and application for production, rollback, seeding, and the Drizzle Studio UI. All commands read from the project's `db/index.ts` configuration file.

## Goals

- Provide a complete database lifecycle CLI without requiring separate tooling
- Support both rapid iteration (db:push) and safe production deployment (db:migrate)
- Enable database seeding with optional reset for clean test environments
- Surface Drizzle Studio with zero additional configuration

## Command Reference

### bun fast db:push

Introspects the current schema, diffs against the live database, and applies changes directly without generating migration files. Intended for development only.

```sh
bun fast db:push
```

### bun fast db:migrate

Generates migration SQL files from the current schema diff and applies all pending migrations in order. Records applied migrations in a `_migrations` table.

```sh
bun fast db:migrate
```

### bun fast db:rollback

Reverts the most recently applied migration and updates the `_migrations` table.

```sh
bun fast db:rollback
```

### bun fast db:seed

Discovers and executes `db/seed.ts`. With `--reset`, clears all table data before seeding.

```sh
bun fast db:seed
bun fast db:seed --reset
```

### bun fast db:studio

Launches Drizzle Studio on a configurable port and opens the browser automatically.

```sh
bun fast db:studio
bun fast db:studio --port 4983
```

## Configuration

All commands load db configuration from `db/index.ts` which must export a default `db` instance created with `createDb()`.

## Constraints

- `db:push` must refuse to run when `NODE_ENV=production` and print an actionable error
- `db:migrate` must apply migrations in lexicographic filename order
- `db:rollback` reverts only the single most-recent migration (not bulk)
- `db:seed` must exit with a non-zero code if `db/seed.ts` is not found

## Out of Scope

- Multi-database migration targeting
- Migration squashing
- Automatic backup before destructive operations
