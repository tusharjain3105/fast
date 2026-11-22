# PRD-162 solution note

## Task 1: columns and constraints, done 2026-11-22

Commits `2f6d2651`, `4f968046`, after one review.

### What shipped

- `column.uuid()` (SQLite-generated v4 default), `boolean()` (0/1 CHECK), `timestamp()`, `json<T>()`
  (`json_valid` CHECK), `enum([...])` (CHECK on the values); `.defaultNow()` (ISO 8601 UTC),
  `.onUpdateNow()` (recorded for the table API), `.references(table.col, { onDelete, onUpdate })` (a real
  `FOREIGN KEY`), `.default(sql\`...\`)`, `.check(sql\`...\`)`; a `sql` tag from `@fast/core/server` that
  writes values as SQL literals (null, booleans, bigint, Date, numbers, strings) and refuses NaN,
  Infinity, undefined, functions, symbols and objects. SQL generation lives in core
  (`server/db-ddl.ts`); existing schemas produce the same SQL as before.
- `db:push` plans every change first, runs them in one transaction, refuses a new foreign key or an
  expression default on an existing table, and compares CHECKs after normalising both sides: a
  declared CHECK missing from an existing column warns (with the migration route) instead of refusing.
- `createDb` turns `PRAGMA foreign_keys` on.

### Decided

PM, not asked (task 1 review): a CHECK that still differs after normalising warns instead of
refusing; `db:push` is one transaction. Implementer proposals accepted: new-kind primary keys emit
`NOT NULL`; a uuid column with `.references()` gets no default; self-references are not supported;
`name` and `columns` are not exposed as column refs on a table.

### What running it found

- Fast never actually turned SQLite foreign keys on, although the PRD assumed it did. Now hand-written
  `REFERENCES` in migrations, seeds, and Better Auth tables on a `createDb` connection are enforced.
- `db:new` (PRD-54) does not exist yet, so refusals point at a rebuild migration in `db/migrations/`.
