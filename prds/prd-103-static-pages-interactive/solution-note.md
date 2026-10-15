# PRD-103 solution note

Merged `44a1a15` into `feat/prd-103` on 2026-10-15 (fast-forward from `main` at `693608d`).

## What shipped

- Static, ISR and PPR pages hydrate in `fast dev` and `fast start`. The page root carries
  `data-fast-hydrate`; the client adopts the server DOM instead of rendering again, so cached text
  (a `new Date()`) keeps the server value.
- PPR holes are numbered apart from the page. The page hydrates first, then each `<Dynamic>` hole once
  its content is patched in (`data-dynamic-ready` plus a `fast:dynamic` event), including a hole held
  back by `pprPatchDelay`. Placeholder content is never hydrated.
- `export const hydrate = false` sends no client script on any render mode. On a PPR page the small
  inline hole-patch script stays, or the holes would keep their placeholder forever.
- `hydrate` is in the route export list and the `Route` type. Docs: `docs/rendering/isr-ppr-static.mdx`,
  `docs/routing/export-based-routing.mdx`.

## Decided by the PM (not in prd.md)

- `fast build` pre-renders static pages inside the root `_layout` and the Outlet anchors, as the server
  renders them. Hydration needs both, so the old "without its `_layout`" limitation is gone.
- `hydrate = false` on PPR keeps only the patch script (above).
- SSR pages in `fast start` stay as they are in this PRD; see follow-ups.

## What running it found

- The pre-rendered `/compiled/static` file went from 633 to 1258 bytes (layout and Outlet markers),
  and the page now loads the client bundle. It is still served natively from Bun's route table.
- Tests seen failing first: with the source changes removed, 7 of 11 dev e2e and 6 prod e2e failed.
- Merged tree: `bun run check` clean, unit 3021 pass 0 fail, e2e root 137, blog 21, prod 38, start 20.
  Implementer also ran `apps/website` playwright: 25 pass.
- Review (fresh reviewer): PASS on FR1 to FR4.

## Follow-ups (in `ROADMAP-launch.md` loose ends)

- High: `fast start` boots SSR pages by clearing the server HTML and rendering again.
- Dev, start and build wrap pages in the root `_layout` only.
- Missing tests: `ssr: { templates: false }` on cached pages, PPR with `hydrate = false` in e2e, a
  delayed hole patch in e2e. Release note: rebuild a `dist/static` built before this PRD.
