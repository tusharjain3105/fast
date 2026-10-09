# PRD - PRD-63: CSS arrives with the HTML

**Type:** bug
**Services:** `@fast/cli`
**Approved:** 2026-10-10 (design, in chat)

## Overview

Pages painted unstyled and then snapped into their styles. PRD-11 requires no
flash of unstyled content; nothing tested it, and two paths broke it.

- **`fast dev`:** the SSR `<head>` carried no CSS. The stylesheet only arrived
  when the client's `?import` JS module appended a `<style>` tag, after the
  import map, `@fast/core` and the route modules had loaded.
- **Pre-rendered production pages (`renderMode = "static"`):** the asset
  manifest only matched CSS named after the page itself, never its layouts', so
  the static HTML linked no stylesheet. Inside the monorepo it matched nothing at
  all, because Bun roots the output above the project.

## Functional requirements

**FR1 Dev inlines CSS.** Every stylesheet SSR has imported is inlined in
`<head>` as `<style id="/<path>" data-ssr-style data-href="<path>">`, on the
first request and every request after it.

**FR2 No second copy.** The client's `?import` module adopts the server's tag
by id and only rewrites it when the CSS differs. HMR keeps swapping the same tag.

**FR3 Pre-rendered pages link their layouts' CSS.** A route's manifest `css`
lists every ancestor `_layout` stylesheet, outermost first, then its own, and
matches output Bun rooted above the project.

## Testing

- `tests/e2e/css-first-paint.spec.ts`: with JavaScript disabled the layout
  stylesheet applies on the first and later requests; with it enabled there is
  exactly one `<style id="/pages/global.css">`.
- `packages/cli/tests/hmr.test.ts`: the style tag carries the id.
- `packages/cli/tests/build.test.ts`: ancestor layout CSS order, and output
  rooted above the project.
