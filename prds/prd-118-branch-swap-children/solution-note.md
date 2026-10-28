# PRD-118 solution note

Merged `6fd360e` into `feat/prd-118` on 2026-10-17 (commits `dfe3076`, `6fd360e`).

## What shipped

- An Outlet with no server markers (its branch was not rendered on the server) renders its page once
  hydration's swaps have run, only if it is then in the document, reusing the boot loader data (no
  second fetch). Placeholders made during hydration remember how to build themselves (WeakMap), so a
  swapped `<Show>`, `<Switch>` or conditional branch renders components, children and nested Outlets
  fresh with their events.
- Mismatch warning: kind, file:line and the `when` expression (compiler `sourceRoot`, dev only), both
  values, and the server writes ignored during the request (dev only, file:line strings, at most 5).

## What running it found

- Root cause: a layout's `{children}` Outlet is built before the layout's `<Show>`; during hydration
  it found no server markers and ran the page in adopt mode, which builds nothing, and the swap reused
  that empty result.
- Review (Sonnet): CHANGES NEEDED (loader refetch in a swapped branch; a detached Outlet would run its
  page), fixed with failing-first tests.
- `stripServerExports` now keeps line numbers (removed spans become their newlines); strip and golden
  tests 33 pass.
- The user's `apps/sample` (its layout writes `authStore.mode` in render) now shows the page on first
  load and on client navigation, with the new warning. Follow-up (low): the ignored-write location
  prints `/_layout.tsx:5:23`, dropping `routes/(auth)`: route-group folders are lost from that path.
- Merged tree: check clean, unit 3300 pass 0 fail, e2e root 182, blog 21, prod 70, start 20, website 25.
