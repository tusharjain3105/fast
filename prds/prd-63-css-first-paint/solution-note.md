# Solution note - PRD-63

## What shipped

- `packages/cli/src/index.ts`: a process-wide `ssrStylesheets` set filled by the
  SSR plugin's `.css` loader and inlined by the dev shell. The `?import` CSS
  module skips rewriting a tag whose text already matches.
- `packages/cli/src/hmr.ts`: `styleTag` adds `id="/<path>"`, the id the import
  module and the HMR client already look up.
- `packages/cli/src/build.ts`: `generateAssetManifest` gives each route its
  ancestor layouts' CSS and matches output on trailing path segments.

## Decisions

- **Process-wide, not per request.** The old code recorded CSS into
  `Fast.server.styles`, which reads a per-request async store. Bun runs a CSS
  module's loader nested under the `.tsx` loader, outside that store, so the set
  was always empty. Bun also caches the CSS module, so the loader runs once per
  process; a per-request set would only ever style the first request. Dev now
  inlines every stylesheet SSR has seen, matching production, which links every
  built stylesheet on every page.
- **Adopt, do not replace.** Keeping the client `?import` module means HMR and
  client-only CSS keep working; it now finds the server's tag by id.

## What running it found

- Before: `curl` of the blog's dev `<head>` had no CSS on any request. After:
  one `<style id="/pages/global.css">` with the compiled Tailwind, on every
  request.
- Before: a throwaway app with a static page built with 0 stylesheet links in
  its pre-rendered HTML. After: 1, and `fast start` serves the page and
  `/pages/_layout.css` (200, `text/css`).
- In the monorepo, `apps/website`'s manifest was `{}`: Bun emitted
  `apps/website/pages/...`, and exact matching found no route. Trailing-segment
  matching fixes that.
- Full unit suite, the fixture e2e (58), blog e2e and riffline e2e pass. The
  blog's `eager-route-queries` spec failed once on a cold dev server and passed on
  retry; it passes 3/3 on both this branch and `main`.

## Left out

- Server-driven navigation collects `navStyles` but does not return them. All
  pages share every stylesheet today, so nothing is missing; it matters if pages
  ever get their own CSS.
- Dev inlines every stylesheet SSR has seen, so the set grows with pages visited and its
  order follows visit order. Pre-rendered pages link only their own and their layouts'
  CSS, so dev and pre-rendered prod differ for apps with per-page CSS.
- A stylesheet whose import is deleted stays inlined until the dev server
  restarts.
