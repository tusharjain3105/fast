# PRD - PRD-54: A user changes their database by following one documented layer

**Type:** feature, breaking
**Services:** `@fast/core/server`, `@fast/db`, `@fast/cli` (db commands, Studio), `@fast/create-fast`, `docs/`, `apps/website`
**Depends on:** nothing
**Approved:** 2026-10-10 (in chat, option A)

## Overview

Found by the user-test runbook (`prds/RUNBOOK-user-test.md`, task 3d): a user asked to add a
due date to the scaffolded todos found no correct guide, and stopped.

Fast has two database layers, both exporting `createDb`, and the code and the docs picked
different ones:

- **What everything runs on: `@fast/core/server`.** `createDb({ url, schema })` with
  `table()` and `column.*`, a thin wrapper over `bun:sqlite` (`packages/core/src/db.ts`, 97
  lines). The create-fast `db` template and `apps/starters/blog` import it, as did `apps/blog`,
  `apps/riffline` and `apps/playground` before they were removed. `fast db:push` reads its `_config.schema`; Studio's
  Database panel (`packages/cli/src/studio/db.ts`) reads its `_db`. Migrations are hand-written
  `db/migrations/NNNN_*.sql` files with a `.down.sql` pair.
- **What the docs recommend: `@fast/db`.** Drizzle, SQLite and Postgres
  (`packages/db/src`). `docs/data/database.mdx` says "Use `@fast/db`. It is the supported layer"
  and shows `db/schema.ts` with `sqliteTable`. No app, template or CLI command uses it.
- **What the docs promise and the CLI does not do.** The docs say `fast db:migrate` "generate[s]
  and appl[ies] migrations". It only applies the `.sql` files already in `db/migrations`
  (`packages/cli/src/db.ts`, `dbMigrate`). Nothing generates one.
- **The website is wrong a third way.** The database section of
  `apps/website/pages/docs/page.tsx` imports `createDb` from `fast/db`, a package that does not
  exist.

So the correct steps for 3d today (write `0002_*.sql` and its `.down.sql`, add the column to
`db/index.ts`, update `server/todos.server.ts`, run `bun run db:migrate`) appear nowhere.

`ROADMAP-gap-closure.md` already reserves this number. It assumed Drizzle wins and sized the
work as small. That holds only if the legacy layer were barely used; it is the one everything
uses, so which layer survives is the decision, and it sets the size.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Which layer is the one users get | **A**: `@fast/core/server` | B and C below |
| Migrations | Hand-written SQL stays, plus `fast db:new <name>` to create the numbered `.sql` and `.down.sql` pair | Generated from schema diffs (only realistic under B, via drizzle-kit) |
| The other layer | `@fast/db` is removed before publishing, no deprecation period (there are no users) | Kept as an opt-in package with its own docs page |
| Off switch | A database is already opt-in: `create-fast --no-db`, and an app with no `db/` folder runs no db code. Unchanged | none |

**A. `@fast/core/server` is the one.** Make the docs true to what ships. Remove `@fast/db`,
rewrite `docs/data/database.mdx` and the website section around `table()`/`column.*` and SQL
migrations, add `db:new`, and give query results typed rows from the schema.
*Costs:* SQLite only, raw SQL through `_db`, no query builder. *Rules out:* Postgres until a
later PRD. *Size:* small; nothing that runs changes.

**B. `@fast/db` (Drizzle) is the one.** Move the template, four apps, `db:push`, `db:migrate`,
`db:seed` and Studio to Drizzle; generate migrations with drizzle-kit; remove the core layer.
*Costs:* the largest option: every app's schema and queries are rewritten, Studio's Database
panel is ported, and a drizzle-kit dependency arrives. *Gets:* a typed query builder,
Postgres, generated migrations. *Size:* large.

**C. Core by default, Drizzle opt-in.** A as the default, with `@fast/db` documented as an
optional package for Postgres or a query builder, renamed so the two never share `createDb`.
*Costs:* two layers to keep working and documented; the CLI and Studio still understand only
one. *Size:* medium.

**Chosen: A.** Everything users touch already runs on it, the reported failure was
the docs, and it can ship before the beta. Postgres and a query builder can follow as their own
PRD once there is demand, without carrying an unused layer until then.

## The shape

```ts
// db/index.ts
import { column, createDb, table } from "@fast/core/server";

export default createDb({
  url: join(import.meta.dir, "app.db"),
  schema: {
    todos: table("todos", {
      id: column.integer().primaryKey().autoIncrement(),
      title: column.text().notNull(),
      done: column.integer(),
      dueDate: column.text(),            // the new column
    }),
  },
});
```

```bash
bun run db:new add-due-date   # db/migrations/0002_add-due-date.sql and .down.sql, empty
# write: ALTER TABLE todos ADD COLUMN due_date TEXT;   and the reverse
bun run db:migrate            # ✓ Applied: 0002_add-due-date.sql
```

## Functional requirements

**FR1 One `createDb`.** (Done by PRD-108, which deleted `@fast/db`; guarded by `packages/cli/tests/no-drizzle.test.ts`.) One package exports `createDb`; the other layer is gone from the repo,
and nothing imports it. The `## Known gaps` line in `docs/README.md` about two layers is
deleted.

**FR2 `fast db:new <name>`.** Creates the next numbered `NNNN_<name>.sql` and
`NNNN_<name>.down.sql` in `db/migrations`, empty with a one-line comment, and prints both
paths. Refuses a name that is not kebab-case, and an app with no `db/` folder.

**FR3 Docs say what the CLI does.** `docs/data/database.mdx` and the website's database section
describe the surviving layer only, with the add-a-column walkthrough above as its "How to use".
Every `db:*` command is described by what it actually does; none claims to generate a
migration unless it does.

**FR4 The template teaches the walkthrough.** The scaffolded `db/index.ts` and README point to
the add-a-column steps. `verify:scaffold` runs them end to end: add a column, `db:new`, write
the SQL, `db:migrate`, insert, read back.

**FR5 Typed rows.** Moved to PRD-162 (2026-11-22), which builds it with the special columns and a typed table API. Rows read through the schema's helpers are typed from the
`table()` definition, so `dueDate` is `string | null` in the editor without a hand-written
interface.

## Testing

- CLI tests for `db:new`: numbering after existing files, name validation, no `db/` folder.
- Unit tests for the typed row helpers.
- `verify:scaffold`: the db combos run the add-a-column flow in both repo and release modes.
- Every app's e2e suite passes (`bun run test:e2e`).
- Rerun the user-test runbook, task 3d, from the docs alone.

## Migration

- Remove `packages/db`. Drop the dependency from
  `@fast/auth` and `@fast/session` package.json files, and move `@fast/session`'s database
  adapter tests to the surviving layer.
- `docs/data/database.mdx`, `docs/README.md` (Known gaps line), `docs/getting-started/*`, the
  website docs page's database section.
- create-fast `db` template and its README text; `/sync-create-fast` carries it.
- `ROADMAP-gap-closure.md` and `ROADMAP-launch.md`: replace the PRD-54 sketch with a pointer
  here, and the size with the chosen option's.

## Out of scope

- Postgres or MySQL: a later PRD, on demand.
- A query builder.
- Data migrations (moving rows), as opposed to schema migrations.

## Review log

| Date | Comment | Decision |
|---|---|---|
| 2026-12-04 | Re-scope before building the open tasks: PRD-162 already rewrote `docs/data/database.mdx` and the website's database section around the one layer, and FR5 moved there | Tasks 1, 3 and 4 shrink to `db:new`, its walkthrough in the docs, the template pointer and the verify:scaffold round trip (PM, not asked) |
| 2026-12-04 | A fresh `db:new` file holds only a comment, which SQLite rejects; applying it would also record it as done | `db:migrate` and `db:rollback` refuse a migration with no SQL yet and name the file (PM, not asked) |
| 2026-12-04 | The walkthrough wrote `due_date`, but SQL column names are the `db/index.ts` keys as written | The walkthrough uses `dueDate` (PM, not asked) |
