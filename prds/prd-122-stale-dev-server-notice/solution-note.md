# PRD-122 solution note

## What shipped

- `packages/cli/src/fast-update-notice.ts`: `fastPackageRoots()` lists the CLI's sibling packages
  (`cli`, `core`, `compiler`, what this process imported) plus every `@fast/*` in the app's
  `node_modules`, resolved through symlinks and deduplicated, watching each one's `src` (or `dist`).
  `watchFastUpdates()` debounces a burst (150 ms) into one call naming the first changed file.
- `fast dev` prints `[fast] Fast was updated (@fast/core/src/...); restart \`fast dev\` to use it.`
  It also sends `notice:` over the HMR socket (the client `console.warn`s it), and every page served
  after the change carries the same `console.warn`, so a page that reloads still shows it. Page and
  PPR shell caches are cleared so a cached document cannot hide it.
- Off switch: `dev: { fastUpdateNotice: false }`, read by `fastUpdateNoticeEnabled()` in
  `dev-config.ts`, mirroring `warnSharedState`.
- Docs: `docs/tooling/cli-and-compiler.mdx` (How to use, plus the config keys table).

## What was decided

- Watch package directories, not the exact modules loaded: Bun's `require.cache` lists only some ESM
  modules, so it cannot say what was loaded. Any edit in a Fast package's `src` counts.
- `@fast/cli`'s `studio/ui/` is excluded: Studio's browser modules are compiled per request.
- Browser console only, no overlay: the existing overlay is the error overlay, and a restart hint is
  not an error.
- The notice stays on every later page until restart; the terminal prints once per burst.

## What running it found

- The browser runtime already rebuilds per request in dev: `/@fast/core/*` is read from disk and
  transpiled on every request with no cache header, and an existing watcher on `packages/core/src`
  already sends a reload. Only the server side was stale.
- Checked by hand against the monorepo: touching `packages/compiler/src/index.ts` printed the notice
  and the next page carried it.
- Watchers (app, core, notice) close together on process exit; `fast dev` has no restart path.
- Tests: `fast-update-notice.test.ts` 10 pass. Unit `bun run test` 3337 pass, 15 skip, 0 fail; e2e root
  185, blog 21, prod 70, start 20.
