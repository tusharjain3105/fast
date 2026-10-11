# PRD - PRD-97: Routes live in routes/

**Type:** feature (breaking rename)
**Services:** `@fast/core`, `@fast/cli`, `create-fast`, apps, tests, docs, PRODUCT.md
**Depends on:** PRD-93, PRD-95 task 1 and PRD-96 merged first (they add `pages/` fixtures)
**Approved:** 2026-10-11 (requested by the user; details decided by the PM on the user's delegation)

## Overview

The user asked to rename the `pages/` directory to `routes/` for clearer naming: since PRD-74 a
file there can serve a page, HTTP handlers, a loader and a socket, so "pages" undersells it. The
name is wired into the CLI scanner and build (`packages/cli/src/index.ts` ~427, 479, 679, 2857),
Studio (`packages/cli/src/studio/apply.ts:63`), the test helper (`packages/core/src/testing.ts:20,49`),
`create-fast` templates, the website, the starters, the e2e fixtures (90 tracked files under
`pages/`), 15 docs pages and PRODUCT.md.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Default directory | `routes/` | Keep `pages/` |
| Off switch | `fast.config.ts` `routesDir` (default `"routes"`), so an app can keep `pages/` or any name | Hard-coded name |
| Old `pages/` | No silent fallback: if `routes/` is missing and `pages/` exists, `fast dev`, `build` and `start` stop with one message naming `git mv pages routes` or `routesDir: "pages"` | Read both; read `pages/` with a warning |
| Migration | Big bang across this repo, as PRD-74: no external users yet | Deprecation period |
| Test helper | `testing.ts` option `pagesDir` becomes `routesDir` | Keep both names |
| Naming inside | A file's default export is still "the page"; only the folder name changes | Rename "page" everywhere |

## Functional requirements

**FR1 Default `routes/`.** Dev, build, start, Studio and the route map read `routes/`.

**FR2 `routesDir`.** `fast.config.ts` `routesDir` changes the directory for every command.

**FR3 Clear failure.** A project with `pages/` and no `routes/` (and no `routesDir`) fails with the
one-line fix, before serving or building anything.

**FR4 Everything moved.** Every app, starter, template, fixture, doc page and PRODUCT.md uses
`routes/`; `git mv` keeps history; `verify:scaffold` passes.

## Testing

- CLI tests: default `routes/`; `routesDir`; the `pages/`-only failure message.
- Every e2e config, the website specs, `verify:scaffold` full matrix.
