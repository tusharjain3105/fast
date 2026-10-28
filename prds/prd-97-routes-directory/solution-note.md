# PRD-97 solution note

## What shipped

- FR1: `fast dev`, `build` and `start` read `routes/`. The resolution lives in
  `packages/cli/src/routes-dir.ts` (`resolveRoutesDir`, `loadFastConfig`); `fast.config.ts` is now
  loaded once per command and Studio reads its `studio` field from the same load.
- FR2: `fast.config.ts` `routesDir` (project-relative) moves the directory for every command, the
  dev module URLs (`/<routesDir>/...`), the built client output (`.fast/dist/client/<routesDir>/`),
  HMR module ids, Studio's Apply and its generated tests, and the route map.
- FR3: with no `routesDir`, `pages/` present and `routes/` missing, each command prints one line
  naming `git mv pages routes` or `routesDir: "pages"` and exits 1 before serving, building or
  touching `.fast/`.
- FR4: every tracked `pages/` moved with `git mv`: the website, the blog starter, the e2e fixture,
  the core rpc-app fixture, both bench apps and all six create-fast templates. Docs, PRODUCT.md,
  READMEs, comments and the open PRDs' task steps (40, 41, 43, 44) say `routes/`.
- `createRpcTester` takes `routesDir` (default `"routes"`) in place of `pagesDir`; the rpc
  endpoint's `middleware.pagesDir` is `middleware.routesDir`.
- The routing docs document the `_` escape hatch: a `_`-prefixed file or folder is not a route, a
  URL starting with `_` comes from `export const path`, and `/__` paths are reserved for dev tools.

## Decisions

- A configured `routesDir` must be a non-empty string naming a directory inside the app; anything
  else stops the command. A configured directory that does not exist is not an error, as an app
  with no `routes/` was not before.
- `pages/` beside `routes/` is not an error: `routes/` is read and `pages/` ignored. On the
  default, `fast dev` prints one yellow line at startup: "pages/ is ignored; Fast reads routes/
  (set routesDir to change it)".
- A `fast.config.ts` that fails to load is a warning in dev, start and build, and the defaults
  apply; only an invalid `routesDir` exits 1.
- Scanner errors, the legacy-alias hint and Studio's waterfall name the configured `routesDir`
  relative to the app (`src/routes/`), not the directory's basename.
- The `/__` reservation is documented, not enforced by the scanner.
- Task 1's commit also moved the fixtures and templates the CLI now refuses (e2e fixture, rpc-app
  fixture, create-fast templates), so the pre-commit suite stayed green; task 2 moved the rest.
- Historical PRD text and `CHANGELOG.md` keep `pages/`. Open PRDs' `prd.md` prose was left; only
  their `prd.json` task steps changed.

## What running it found

- The `routesDir` check needed to come before the dev banner and the build's `.fast/` cleanup, or
  a refused app still printed "Starting" or wiped its old build.
- A blind `pages/` to `routes/` rewrite also hit Astro's real `src/pages/`; those references were
  restored.
- `bun run test`, `bun run check`, all five e2e configs and `verify:scaffold` (214/214, repo and
  release) pass.
