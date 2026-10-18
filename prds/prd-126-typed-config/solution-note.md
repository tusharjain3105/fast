# PRD-126 solution note

## What shipped

- `@fast/core/config` (`packages/core/src/config/index.ts`): `FastConfig`, one nested interface per block, and `defineConfig`, an identity function typed `(config: FastConfig) => FastConfig`. Every member's doc comment ends `Default: ...`.
- `packages/core/src/config/keys.ts`: `CONFIG_KEYS`, the one list of keys (dotted path, accepted runtime kinds, default value, default text, summary). `packages/core/tests/config/config.test.ts` holds the CLI to it the way `route-export-list.test.ts` holds route exports: every key the CLI reads is listed, nothing listed is unread, `FastConfig` and each block interface have exactly the listed members, each documented with the list's default, and `docs/tooling/config.mdx`'s table matches the list row for row.
- `packages/cli/src/config.ts`: the validator. An unknown key at any depth fails with the key path and the closest known key; a wrong type names the key path and what it accepts. The existing per-key readers run behind it, so their messages are byte for byte what they were (one test per message). `loadFastConfig` validates what it loads; `fast dev`, `fast start` and `fast build` exit 1 on an invalid config.
- `<html lang="en">` and `<meta name="viewport" content="width=device-width, initial-scale=1">` in `documentShell()` (dev and start) and `wrapDocument()` (static build), from `packages/cli/src/document-config.ts`; `lang: false` and `viewport: false` drop them.
- `fast config` prints each resolved leaf key, its value and `fast.config.ts` or `default`; `--json` prints the resolved object. Exit 1 with the validator's message for an invalid file, or the error for a file that throws.
- create-fast's base template ships `fast.config.ts` in the PRD's shape; the scaffolder writes the app's name into `title` and `titleTemplate`. The blog starter and the website use `defineConfig`. `verify:scaffold` gained four checks per combination: the file uses `defineConfig`, `tsc` covers it, a copy with a misspelt key fails `tsc`, and `fast config --json` resolves the expected title and `lang`.
- Docs: new `docs/tooling/config.mdx` (five sections, the key table), `fast config` in the CLI page (its partial key table now points at the new page), getting started shows the file, the titles example uses `defineConfig`, PRODUCT.md has a `fast.config.ts` section, the website's file tree lists it.

## Decided

- `routes.warnUnknownExports` is on `FastConfig`. FR1's list left it out, but the CLI reads it and the guard requires every read key (implementer, 2026-10-18). The leaf fields of the listed blocks (`server.origin`, `server.constantState`, `server.constantRoutes`, `cache.maxEntries`, `publicMaxMemoryBytes.file`/`.total`, `studio.path`, `dev.*`, `ssr.templates`) are listed and typed individually.
- The scaffold's `titleTemplate` moved from the root layout to the config, as the PRD's shape has it. Keeping PRD-125's layout template as well would have wrapped every title twice ("About | my-app | my-app"). The blog starter and the website moved theirs the same way; titles are unchanged (implementer, 2026-10-18).
- The starter and the website omit `publicDir`: neither has a `public/` folder, and the default is the same value (implementer, 2026-10-18).
- A `fast.config.ts` that throws while loading still warns and runs on the defaults, as before; only a file that loads but does not validate stops the command. `fast config` exits 1 for both, since printing defaults would misreport (implementer, 2026-10-18).
- Keys that had no check before now get the generic type check (`dev.*`, `routes.*`, `studio`, the `ssr` block, `lang`, `viewport`). `ssr: true` or `dev: { warnSharedState: "no" }`, previously ignored, now fail at load. A default export that is not an object fails; a file with no default export still means no config (implementer, 2026-10-18).
- Suggestions: the sibling key within edit distance 2, case-insensitive, then a field of that name in another block (`templates` suggests `ssr.templates`), else the known keys at that level (implementer, 2026-10-18).
- `fast config` prints leaf keys only; a block the file sets to a single value (`studio: false`, `publicMaxMemoryBytes: 1024`) is one row. A key whose default is "none" prints its documented default text (implementer, 2026-10-18).
- `apps/sample` is not in this repository (it lives only in the user's checkout, which this work does not touch) and riffline no longer exists, so neither changed. No PRD-73 server type exists to fold in; the `server` keys the CLI reads are on `FastConfig` (implementer, 2026-10-18).
- `sync-create-fast`: `verify:scaffold` was run directly; `.synced-version` stays 0.2.2, as no release happened (implementer, 2026-10-18).

## What running it found

- The guard's read scan needed every block field read in one recognisable form, a cast of a variable named for the block. `readMemoryLimits`, `readCacheConfig` and `resolveStudioConfig` were rewritten to it; behaviour is unchanged.
- The double-wrapped titles above surfaced on writing the scaffold's file: PRD-125 had put the app's template in the root layout, and the PRD's shape adds one to the config.
- `verify:scaffold` in release mode confirmed the packed `@fast/core` resolves `@fast/core/config` with types: the misspelt-key probe fails `tsc` in all ten apps.

## Counts

- `bun run test`: 3539 pass, 15 skip, 0 fail (3554 tests, 259 files).
- `bun run test:e2e`: dev 191, blog starter 22, production 70, start 24, all passed.
- `bun run verify:scaffold`: 270/270 checks.
- `bun run check`: clean.
