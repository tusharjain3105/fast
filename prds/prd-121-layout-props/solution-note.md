# PRD-121 solution note

## What shipped

- `export interface LayoutProps { children: Node }` next to `PageProps` in
  `packages/core/src/router/loader.ts`, with a JSDoc example, exported from `@fast/core`.
  `PageProps` is unchanged.
- Type fixture `packages/core/tests/router/layout-props-types.test.tsx`, checked by `bun run check`:
  `children` reads as `Node`, a missing or string `children` is rejected.
- Layouts switched from `{ children?: Node }` to `LayoutProps`: the `create-fast` base and tailwind
  templates, `apps/starters/blog`, `apps/website`, the 13 `tests/e2e/fixture-app` layouts, and the
  layout snippets in `docs/routing/layouts-outlets.mdx`, `docs/routing/introduction.mdx` and
  `docs/reactivity/server-and-shared-state.mdx`. The layouts page lists `LayoutProps` in its API table.
- The scanner's missing-default-export hint now reads
  `export default function Layout({ children }: LayoutProps)`.

## What was decided

- `children` is required, not optional: Fast always calls a layout with `{ children }`, so the old
  hand-written `children?: Node` was looser than the runtime.
- Unit tests that define inline layouts in package `tests/` keep their local annotations; they are
  test harness code, not examples a reader copies.

## What running it found

- Nothing broke: no layout relied on `children` being optional.
- Tests: unit `bun run test` 3327 pass 0 fail; e2e root 185, blog 21, prod 70, start 20.
