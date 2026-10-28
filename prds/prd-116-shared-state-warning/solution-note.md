# PRD-116 solution note

Merged `79937d6` into `feat/prd-114` on 2026-10-17 (commits `6f9091f`, `493b470`, `79937d6`).

## What shipped

- `packages/core/src/reactivity/shared-state.ts`: when `fast dev` turns the check on, a server
  `state()`/`store()` created outside a render gets a guarded setter; a write during a server render
  warns once per signal (keyed by creation line, since dev re-imports route modules), naming where it
  was created and the app's first non-`node_modules` frame that wrote it, with the docs link and the off
  switch. Nested store writes and array mutations are caught. Everything else keeps the plain setter,
  so `fast start` pays nothing per write.
- Off switch `dev: { warnSharedState: false }` (`packages/cli/src/dev-config.ts`).
- `docs/reactivity/server-and-shared-state.mdx` with the four alternatives (derive from the URL, loader
  data, state inside the component, write only in the browser), linked from `state.mdx`, `store.mdx`
  and `docs/README.md`.
- Compiler: injected imports no longer add a line, and go after a shebang. Every warning and error
  overlay line was one too low before. Guarded by `packages/compiler/tests/line-preservation.test.ts`.

## Decided

- Warn, not throw; dev only. Docs link is the GitHub blob URL until a docs site exists.
- Loader and API-handler writes are out of scope (documented).

## What running it found

- No false positives across the 40 fixture pages, `url`, or a module-level `query()`. A module-level
  `form()` field written in a render warns, correctly.
- Verified outside the monorepo: real copies of core, cli and compiler in a temp app's `node_modules`
  log the warning with correct lines.
- Merged tree: check clean, unit 3224 pass 0 fail, e2e root 166, blog 21, prod 60, start 20, website 25.
  Reviews (Sonnet): CHANGES NEEDED (minor), fixed.
