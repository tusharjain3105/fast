# PRD-113 solution note

Merged `439eb9c` into `feat/prd-113` on 2026-10-16.

## What shipped

- JSX reads rooted only at an import (children, attributes, component props) compile to
  `_readImported(() => expr)`. It evaluates the read once and compares a global reactive-read counter
  (bumped by `state.value`, `compute.value` and store `track()`) before and after: no reactive read
  returns the plain value (`===` the export, no compute, no markers); otherwise the already-evaluated
  Computed is returned. The counter also runs on the server, so server and client choose alike and
  hydration ids align.
- Local reads compile byte-identically. Conditionals, `.value` on an import, and expressions mixing a
  local store with an import still compile to `compute()`.

## Decided by the PM

- Fix at runtime, not by changing component props to getters (a props-model change that needs a design)
  and not by leaving imported reads unwrapped on components (store reads would stop updating).
- A read that is plain at first render and reactive later stays plain; documented limitation.

## What running it found

- The first implementer was stopped when a session ended; a second one finished from its uncommitted
  work, kept the design, and fixed a hydration test that leaked SSR and DOM state.
- Shown failing against base: 8 compiler and core tests; with a stub that always returns `compute`,
  4 core tests still fail (identity, SSR choice, mixed page hydration).
- Hot path: one integer increment per reactive read; no allocation. The `ssr` bench route reads an
  imported array, now one compute per request (pre-112 had none, PRD-112 had one plus markers).
  To measure at the next bench run.
- Merged tree: check clean, unit 3113 pass 0 fail, e2e root 156, blog 21, prod 54, start 20,
  website 25. Review (Sonnet): PASS.
