# PRD - PRD-162: The schema says what a column is, and every row comes back typed

**Type:** feature
**Services:** `@fast/core/server` (`createDb`, `column`, `table`, the table API), `@fast/cli` (`db:push`, Studio's Database panel and schema reader, the MCP build tools), `create-fast` (the db template), docs
**Depends on:** PRD-54 (one `createDb`; this PRD takes over its task "Typed rows from the table() schema"), PRD-108 (Drizzle removed)
**Approved:** 2026-11-22 (user: special columns plus a typed table API, option A). Rows marked PM were decided by the PM, not asked.

## Overview

`createDb` (`packages/core/src/db.ts`) knows four SQLite storage types (`integer`, `text`, `real`,
`blob`) and five modifiers (`primaryKey`, `autoIncrement`, `notNull`, `unique`, `default`). A
string default is always quoted (`defaultSQL`, `packages/cli/src/db.ts:27`), so no default can be an
SQL expression such as `CURRENT_TIMESTAMP`. There are no uuid, boolean, timestamp, JSON or enum
columns and no foreign keys, and nothing reads or writes rows: apps write raw SQL through `db._db`
and hand-write row interfaces. Studio's `create_entity` generator falls back to integer ids for the
same reason. A user's blog schema (2026-11-22) had to encode relations as `xId` text columns,
booleans as 0/1 and times as ISO text set by app code.

PRD-54 planned "typed rows from the `table()` schema" (its task index 2, not started). PRD-108 moved
automatic cache table tags to `createDb`, "whose query surface must know the tables a query reads":
this PRD is that query surface.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Scope | Special columns and constraints in the schema, plus a minimal typed table API generated from it (user, 2026-11-22: A) | Schema only; not now |
| New column types | `column.uuid()` (text, default a v4 UUID made by SQLite), `column.boolean()` (integer 0/1 with a `CHECK`), `column.timestamp()` (ISO 8601 text), `column.json<T>()` (text holding JSON, `CHECK (json_valid(...))`), `column.enum([...])` (text with a `CHECK` on the values) (PM, not asked) | Native types per database (SQLite has none) |
| New modifiers | `.defaultNow()` on `timestamp` (SQLite default), `.onUpdateNow()` (set by the table API on update), `.references(otherTable.col, { onDelete?, onUpdate? })` emitting a real `FOREIGN KEY` (Fast already turns `PRAGMA foreign_keys` on), `.default(sql\`...\`)` for an SQL expression default, `.check(sql\`...\`)` (PM, not asked) | Expression defaults as plain strings (ambiguous with text values) |
| Table API | `db.<table>` for every table in the schema: `insert(row)` and `insertMany(rows)` returning the inserted rows, `find(where?, { orderBy?, limit?, offset? })`, `findOne(where)`, `update(where, patch)` returning the changed rows, `delete(where)` returning the count, `count(where?)`. `where` is an object of column equalities (AND), with `in` arrays and `null` (PM, not asked) | A query builder with joins and expressions (out of scope); only typed `query<T>()` over raw SQL |
| Raw SQL | Stays: `db._db` is unchanged, and `db.sql\`...\`` runs a tagged template with bound parameters and returns plain rows. Typed mapping applies only to the table API (PM, not asked) | Remove `_db` |
| Value mapping | The table API maps on the way in and out: boolean to and from 0/1, JSON to and from text, timestamps as ISO strings in and out (a `Date` is accepted on write), enums checked on write. Raw SQL sees stored values (PM, not asked) | `Date` objects on read (surprising across rpc and loaders, which serialize to strings anyway) |
| Types | Inferred from the schema with no codegen: `notNull` and `primaryKey` columns are required non-null on read; columns with a default, `autoIncrement`, `uuid`, or `defaultNow` are optional on insert; `json<T>` reads as `T`; `enum` as the union. `RowOf<typeof db.posts>` and `InsertOf<...>` are exported (PM, not asked) | Generated types in `.fast/` |
| `db:push` and constraints | New tables get every constraint. A new column gets its type, default and `CHECK`; SQLite cannot add a `FOREIGN KEY` or change a constraint on an existing table, so `db:push` refuses that change with the exact message and points to a migration (`db:new`, PRD-54). No silent table rebuild (PM, not asked) | Rebuild the table automatically |
| Existing apps | Every current schema keeps working unchanged; the four storage types and five modifiers stay. The new columns are opt-in by use (PM, not asked; Fast's "nothing forced" rule) | Migrate templates' ids to uuid automatically |
| Studio and MCP | The Database panel and `read-schema.ts` show the new types, defaults and references; `create_entity` gains `uuid` ids, `boolean`, `timestamp` and references; a relation field in a generated entity becomes `.references()` (PM, not asked) | Studio unchanged |
| Server only | The table API lives in `@fast/core/server`; reaching it from browser code fails the build as `createDb` does today (PM, not asked) | |
| Tracking | Table API reads and writes go through the instrumented `_db`, so traces, PRD-160's render-mode tracking and later cache table tags see them with the tables involved (PM, not asked) | |

## The shape

```ts
// db/index.ts
import { column, createDb, sql, table } from "@fast/core/server";

const users = table("users", {
  id: column.uuid().primaryKey(),
  email: column.text().notNull().unique(),
  role: column.enum(["reader", "author", "admin"]).notNull().default("reader"),
  suspended: column.boolean().notNull().default(false),
  createdAt: column.timestamp().notNull().defaultNow(),
});

const posts = table("posts", {
  id: column.uuid().primaryKey(),
  authorId: column.uuid().notNull().references(users.id, { onDelete: "cascade" }),
  title: column.text().notNull(),
  meta: column.json<{ tags: string[] }>(),
  status: column.enum(["draft", "published"]).notNull().default("draft"),
  publishedAt: column.timestamp(),
  updatedAt: column.timestamp().notNull().defaultNow().onUpdateNow(),
});

export default createDb({ url: "app.db", schema: { users, posts } });
```

```ts
// server/posts.server.ts
import db from "../db";

const post = await db.posts.insert({ authorId, title: "Hello" });
// post.id is a uuid, post.status is "draft", post.meta is { tags: string[] } | null

const drafts = await db.posts.find({ authorId, status: "draft" }, { orderBy: { updatedAt: "desc" } });
await db.posts.update({ id: post.id }, { status: "published", publishedAt: new Date() });
const count = await db.users.count({ suspended: false });   // suspended is a boolean
const rows = db.sql`select count(*) as n from posts where title like ${"%fast%"}`;
```

## Functional requirements

**FR1 Columns and constraints.** The new types and modifiers produce the SQL above on `CREATE TABLE`
(types, `CHECK`s, `FOREIGN KEY ... ON DELETE/UPDATE`, expression defaults including the uuid and
`CURRENT_TIMESTAMP`-style ISO default). `db:push` adds new columns with their type, default and
`CHECK`, and refuses a new foreign key or a changed constraint on an existing table with a message
naming the table, the column and the migration route. Literal `.default()` behaves as today.

**FR2 The table API.** `db.<table>` exists for every schema table with `insert`, `insertMany`,
`find`, `findOne`, `update`, `delete` and `count` as decided, all parameterised (no string
interpolation of values or identifiers outside the schema's own names), mapping values both ways,
applying `onUpdateNow`, and returning rows typed from the schema. `db.sql` runs a bound tagged
template. Errors from constraints (unique, check, foreign key) are thrown as a Fast error naming the
table and column.

**FR3 Types.** `RowOf` and `InsertOf` are inferred from `table()` with no generated files; a wrong
column name, a missing required insert field, a wrong enum value or a wrong JSON shape is a type
error. Existing schemas type-check unchanged.

**FR4 Studio and MCP.** The Database panel, `read-schema.ts` and the MCP read tools show the new
types, defaults, enums and references; `create_entity` generates `uuid` ids and the new types, and
relations as `.references()`.

## Non-functional requirements

- No new runtime dependency; SQLite only (Postgres remains a later PRD, per PRD-108).
- The table API's overhead over the same raw statement is within 10% on insert and find (prepared
  statements cached per table and shape).

## Testing

- Core: SQL generated for each type and modifier; `db:push` on a new table, a new column, and a
  refused foreign key on an existing table; the table API's operations, value mapping, `where`
  forms, `onUpdateNow`, constraint errors; parameterisation (an injection attempt in a value is
  stored as text).
- Types (`tsc`): inferred rows and inserts, errors for wrong columns, enums, JSON and missing
  required fields; an existing schema unchanged.
- CLI: Studio's schema reader and Database panel data, `create_entity` output.
- `verify:scaffold`: the db template uses `column.uuid()` and `timestamp().defaultNow()` and the table
  API in its todos example, migrates and runs.
- A small benchmark for FR2's overhead NFR, recorded in the solution note.

## Migration

- `docs/data/database.mdx`: column types, constraints, the table API, `db.sql`, what `db:push` refuses.
- create-fast's db template and the blog starter: the todos and articles examples use the table API.
- `PRODUCT.md` data section; the Fast Field Guide's database entry.
- PRD-54: its task "Typed rows from the table() schema" moves here (noted in its prd.md).

## Out of scope

- Joins, includes and a general query builder; aggregates beyond `count`.
- Postgres or other databases.
- Automatic table rebuilds for constraint changes.
- Cache table tags (the caching PRD builds them on this API).
