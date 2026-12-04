# PRD-54 solution note

## Task 2: one createDb

Done by PRD-108, which deleted `@fast/db`; guarded by `packages/cli/tests/no-drizzle.test.ts`.

## Tasks 1, 3 and 4: db:new, the docs and the template, done 2026-12-04

Branch `feat/prd-54-db-new`: `d968e310` (task 1), `39f13307` (task 3), `003db7a6` (task 4).

### What shipped

- `fast db:new <name>` writes `db/migrations/NNNN_<name>.sql` and `.down.sql`, numbered one past the
  highest existing prefix (3-digit legacy names read, 4 digits written), each with a one-line comment,
  and prints both paths. It refuses a name that is not kebab-case and an app with no `db/` folder, and
  creates `db/migrations` when only `db/` exists.
- `db:migrate` and `db:rollback` refuse a migration file that has no SQL yet, by name, so an empty file
  is never recorded as applied.
- Docs: `docs/data/database.mdx` lists `db:new` and has the add-a-column walkthrough in "How to use";
  `docs/tooling/cli-and-compiler.mdx` no longer says `db:migrate` generates migrations;
  `docs/getting-started/index.mdx` and the website's docs page point to the walkthrough; `PRODUCT.md`
  lists the command.
- create-fast: a `db:new` script, an "Add a column" README section and a pointer comment in
  `db/index.ts`; the blog starter has the same.
- `verify:scaffold` runs the walkthrough for the db combos and the blog in repo and release modes: add
  a column, `db:new`, write the SQL, `db:migrate`, insert, read back (24 checks).

### What running it found

- SQLite rejects a file with only a comment ("no valid SQL statement"), which is what `db:new` writes;
  hence the guard.
- Release mode of `verify:scaffold` packs the working tree (`bun pm pack`) into a temporary FAST_HOME,
  so it tests unreleased commands; `db:new` passing there proves it.
- Results: `verify:scaffold` 512 of 520 (the 8 failures are "actionlint runs": no mise version set on
  this machine), blog starter e2e 43 passed, pre-commit full suite 8586 pass.
- The runbook's task 3d is now answered by the docs alone and checked by the scaffold round trip.

### Review fixes (`96d52fb0`)

- Migrations sorted as strings put a new `0002_x.sql` before a legacy `001_init.sql` (the e2e
  fixture), so a fresh database would run them out of order. `db:migrate` and Studio's migration lists
  now order by numeric prefix, then name; same-width names keep today's order.
- The empty-file guard strips block comments before line comments, so `/* -- */` counts as empty.
- `db:new` writes with `wx`, never overwriting a file.
