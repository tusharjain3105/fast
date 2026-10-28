# PRD-108 solution note: remove Drizzle from Fast

Merged into `feat/export-routes` as `8392158`, from `e909ce7` (the PRD) and `25c8b87` (review
fixes).

## What shipped

- **`@fast/db` is deleted,** along with `drizzle-orm` and `drizzle-kit` as dependencies,
  `fast db:studio` and the dev alias. A guard test (`packages/cli/tests/no-drizzle.test.ts`)
  fails if they come back.
- **`@fast/auth`** runs on Better Auth's built-in `bun:sqlite` support, and its tables come from
  Better Auth's own migrator.
  - Each `createAuth` runs one migration, and every mount shares it.
  - Migrations on the same database run one after another, across instances.
  - A failed migration is logged once at startup, and auth requests answer 500.
- **`@fast/session`'s database adapter** takes a `bun:sqlite` `Database` or `createDb`'s handle.
- **Docs and `PRODUCT.md`** describe `createDb` as Fast's layer, with "Using an ORM" / "Bring
  your own ORM" sections.

## Public API changes (fine before the first release)

- `CreateAuthConfig.db` is now `Database | DbInstance`, and `migrateAuth` is async.
- The auth tables use Better Auth's camelCase columns.
- With no `db`, auth uses Better Auth's in-memory store.
- `SessionConfig.db` is now `Database | SessionDbHandle`.

## What running it found

- **Review 1:**
  - two mounts on one database raced the migration ("table already exists", then 500s);
  - migration failures were silent until the first request.

  Both are fixed, with tests.
- **After merging:** `bun install` leaves an untracked `packages/db/node_modules` in existing
  checkouts, so the guard's "packages/db is gone" check fails until it is removed. A follow-up
  makes the guard check tracked files only.
- **Verification on the merged tree:**
  - `bun run check` passes;
  - unit 2773 pass, 0 fail;
  - e2e root 122 (1 skipped), blog starter 21, production 28, start 18, website 25;
  - `verify:scaffold` 214/214 on the branch.
