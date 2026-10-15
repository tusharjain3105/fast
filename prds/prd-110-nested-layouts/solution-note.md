# PRD-110 solution note

Merged `90e8d82` into `feat/prd-110` on 2026-10-15 (commits `acaa401`, `90e8d82`).

## What shipped

- One resolver, `packages/core/src/router/layout-chain.ts`: every `_layout.tsx` from `routes/` to the
  page's directory, outermost first, dynamic segment directories included. Used by the dev server,
  `fast start`, the build manifest, the client entry, the static pre-render, the dev boot script and
  Studio Speed. The route index lists layout files; a layout with no default export fails at startup
  naming the file.
- Client navigation keeps the layouts two pages share; an Outlet now disposes the child Outlets of a
  layout it replaces.
- `docs/routing/layouts-outlets.mdx`: layouts render their page through `{children}`; `<Outlet />` is
  internal and does not belong in `_layout.tsx` (the old examples would not have worked).

## Decided by the PM

- FR4: nav partials still return the page alone; newly entered layouts render on the client.
- The build manifest's single `layout` became `layouts`, keyed by project-relative path. Old builds
  need a rebuild.

## What running it found

- Existing bug fixed: a removed nested layout's inner Outlet kept rendering every later page a second
  time off screen, and a layout could report its page loaded before the page's data arrived.
- `fast start`'s client entry never intercepts links on hydrated pages and never registers
  `navigation = "server"`: moved into PRD-111 as FR3.
- Tests seen failing first (dev e2e 9 of 9 on the base). Merged tree: check clean, unit 3060 pass 0
  fail, e2e root 146, blog 21, prod 46, start 20, website 25. Review (Sonnet): PASS.
- Gaps: no PPR page under a nested layout; the plain-SSR native path now needs every layout module
  loaded, to be measured in the next bench run.
