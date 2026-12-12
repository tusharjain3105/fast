# PRD - PRD-167: A layout that never changes ships no JavaScript, and navigation stops needing it

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler`, `@fast/cli`, docs
**Depends on:** PRD-166 (static components), PRD-33.4 (server navigation), PRD-103
**Status:** Approved 2026-12-12 (all rows, user: "sounds good")

## Overview

PRD-166 removes static components, but pages and layouts still ship because client navigation
re-runs the page and layout code even when the server sends the HTML partial
(`packages/core/src/dom/layout-outlet.ts:~338`, `_hydrateInto`). A layout also has to run on the
client to adopt the `<Outlet>` anchors and persist across navigation. The user chose to include
this ("A + B", 2026-12-12), so the page and layout shells are in scope, in a second PRD because
the navigation change is a larger and riskier piece than the compiler work.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Scope | Static layouts and static pages: their code is not run on the client for a navigation whose partial the server sent (user, 2026-12-12) | Components only |
| Static layout | A layout with no reactive element of its own that places only `children` and static content (same rules as PRD-166) | |
| Navigation | The partial path hydrates only the dynamic parts it contains and never runs a static page's function (user, 2026-12-12) | Always run the page |
| Outlet | A static layout keeps its `<Outlet>` anchors from the server markup and the client adopts them without the layout code (user, 2026-12-12) | Keep the layout code |
| Persistence | A static layout persists across navigation as today (user, 2026-12-12) | |
| Dev parity | Same as PRD-166: `fast dev` and `fast build` (user, 2026-12-12) | |
| Off switch | `hydration: { auto: false }` or `{ layouts: false }` in `fast.config.ts` (user, 2026-12-12) | |

## Functional requirements

**FR1 Static pages and layouts.** PRD-166's classification extends to route and layout modules.

**FR2 Navigation.** For a static target, the client inserts the server's partial and runs no page
or layout function; dynamic children inside it still hydrate.

**FR3 Outlet and persistence.** Outlet anchors, layout persistence, scroll, back and forward, and
`navigation = "server"` behave as today.

**FR4 Tooling.** HMR, Studio, error and not-found layouts (`NotFound`, `ErrorPage`) keep working.

**FR5 Off switch.** The config switch restores today's behaviour.

## Testing

Unit and `ssrThenHydrate` tests for the partial path; Playwright specs for layout persistence,
server navigation, back and forward, scroll restore, `NotFound` and `ErrorPage`, a dynamic child
inside a static layout, and a bundle assertion that a static layout's code is absent from the
client chunks.

## Out of scope

- Streaming (PRD-102).
- Package layouts.
