# PRD - PRD-111: fast start hydrates SSR pages

**Type:** bug fix
**Services:** `@fast/cli`, `@fast/core`
**Depends on:** PRD-110 (both change how pages are wrapped and booted in `packages/cli/src/index.ts`)
**Approved:** 2026-10-15 (PM, on the user's delegation; found by PRD-103)

## Overview

In `fast start`, the built client entry boots an SSR page by clearing the server HTML and rendering the
page again, and plain links reload the whole page. `fast dev` hydrates SSR pages, and since PRD-103
static, ISR and PPR pages hydrate in both (the `data-fast-hydrate` mark on the page root,
`packages/cli/src/index.ts` ~2164, ~3823). So production, the mode that matters, does the slowest
thing on the most common page type: a full client render after the server already rendered, a flash,
and lost SPA navigation.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Boot | SSR pages in `fast start` hydrate exactly as in `fast dev`, through the same path PRD-103 uses | Keep client render in production |
| Navigation | Links are SPA navigations in `fast start`, as in dev | Full page loads |
| Off switch | `export const hydrate = false` (PRD-103) still sends no script; otherwise none, a bug fix | |

## Functional requirements

**FR1** Under `fast start`, an SSR page's server DOM is adopted, not replaced: a node marked before
boot is the same node after.
**FR2** Handlers, `query()`, `bind:` and layout state work, and an internal link navigates without a
full page load.
**FR3** The production client entry intercepts links on every page mode (static and ISR pages too)
and registers routes' `navigation = "server"`, as the dev entry does (both found missing by PRD-110).
**FR4** No dev code reaches the browser in `fast start` (no HMR client, no devtools).

## Testing

- e2e-prod: tag a server node with a property before boot, assert it survives; a counter in the layout
  survives a link click; no `beforeunload`/full reload on navigation.
- Keep `tests/e2e-prod` and the `start` suite green.
