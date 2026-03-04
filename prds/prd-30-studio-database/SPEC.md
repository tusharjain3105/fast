# PRD-30: Fast Studio Database

## Overview

Fast Studio's database panel wraps Drizzle Studio and extends it with Fast-specific context: migration history, query performance metrics, seed runner UI, and schema relationship visualisation. Accessible from the Studio sidebar as a dedicated panel group.

## Goals

- Full database visibility without leaving the Studio development environment
- Migration lifecycle management with one-click apply and rollback
- Query debugging with performance metrics and slow-query highlighting
- Visual schema understanding via auto-generated entity relationship diagram
- Seed management integrated with the CLI's `db:seed` behaviour

## Features

### DB Viewer

Embeds or links to Drizzle Studio for table browsing and row editing. Launched on-demand (not always-on) to avoid resource consumption when not needed. When embedded, opens in an iframe on a sub-port.

### Migration History

- Table listing all migration files in `db/migrations/`
- Status column: `applied` (with timestamp) | `pending` | `rolled back`
- SQL preview: click to expand the migration SQL
- Apply button: runs `db:migrate` for pending migrations
- Rollback button: runs `db:rollback` on the most-recently-applied migration

### Query Runner

- Textarea for raw SQL input
- Run button executes against the configured database
- Results table with row data
- Performance metrics: execution time in ms
- Slow query indicator: visual flag when execution time exceeds 100ms
- History: last 20 queries stored in Studio session (not persisted)

### Seed Runner UI

- Detects presence of `db/seed.ts`
- Shows last run timestamp (stored in Studio local state)
- Run Seed button (without reset)
- Reset + Seed button (with --reset flag)
- Output log panel: streams stdout/stderr from seed execution

### Schema Relationship Visualiser

- Auto-generates an entity relationship (ER) diagram from the Drizzle schema
- Renders tables as boxes with column names and types
- Draws arrows for foreign key relationships
- Shows table row counts (queried live)
- Shows index coverage per table (indexed columns highlighted)

## Studio Database API Endpoints

| Method | Path                              | Description                        |
|--------|-----------------------------------|------------------------------------|
| GET    | /studio/api/db/migrations         | List migrations with status        |
| POST   | /studio/api/db/migrate            | Apply pending migrations           |
| POST   | /studio/api/db/rollback           | Rollback last migration            |
| POST   | /studio/api/db/query              | Execute raw SQL query              |
| POST   | /studio/api/db/seed               | Run seed with optional reset flag  |
| GET    | /studio/api/db/schema             | Get schema graph data              |

## Constraints

- Drizzle Studio must only start when the DB Viewer panel is actively opened (lazy launch)
- Query runner must reject non-SELECT statements unless a `dangerousWrite: true` flag is set in the UI
- Rollback button is disabled if there are no applied migrations
- Seed runner is disabled with a tooltip if `db/seed.ts` does not exist
- ER diagram must handle schemas with 50+ tables without performance degradation

## Out of Scope

- Multi-database switching in Studio
- Query plan analysis (EXPLAIN)
- Table data export (handled by Drizzle Studio)
- Real-time table row updates (use Drizzle Studio)
