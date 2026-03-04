# PRD-18: Database Integration

## Overview

Fast provides `createDb()` that configures Drizzle ORM with the appropriate adapter. SQLite via Bun's native `bun:sqlite` is the default for zero-config development. Postgres and MySQL adapters are available for production. Schema definitions re-export Drizzle helpers via `fast/db` for a unified import source.

## Goals

- Zero-config database access in development using SQLite
- Seamless promotion to Postgres or MySQL in production without code changes
- Single import path (`fast/db`) for all schema definition helpers
- Environment-variable-driven adapter selection for 12-factor compliance

## API Surface

### createDb()

```ts
import { createDb } from 'fast/db'

export const db = createDb({
  adapter: 'sqlite',   // 'sqlite' | 'postgres' | 'mysql' — optional, defaults to 'sqlite'
  schema: { users },   // Drizzle schema object
  url: './dev.db',     // optional, defaults by adapter
})
```

Returns a fully configured Drizzle instance with type-safe query methods.

### Schema helpers re-export

```ts
import { table, text, integer, timestamp, primaryKey, relations } from 'fast/db'
```

All standard Drizzle schema helpers available from a single import.

### Adapters

| Adapter   | Package             | Default URL         |
|-----------|---------------------|---------------------|
| sqlite    | bun:sqlite (native) | `:memory:` in test, `./dev.db` in dev |
| postgres  | postgres.js         | `Bun.env.DATABASE_URL` |
| mysql     | mysql2              | `Bun.env.DATABASE_URL` |

### Environment Variables

| Variable       | Purpose                              |
|----------------|--------------------------------------|
| DB_ADAPTER     | Override adapter ('sqlite' \| 'postgres' \| 'mysql') |
| DATABASE_URL   | Connection string for Postgres/MySQL |
| NODE_ENV       | Influences SQLite default URL        |

## Constraints

- `createDb()` must be synchronous — no top-level await required
- Drizzle instance must be fully typed based on the passed schema
- `fast/db` must not bundle adapter code that is not selected (tree-shakeable)
- MySQL adapter is optional; warning logged if mysql2 is not installed

## Out of Scope

- Connection pooling configuration (delegated to underlying driver)
- Multi-database / multi-tenant setups
- Schema introspection without Drizzle
