# PRD - PRD-40: Website app, root layout and site search shell

**Type:** feature
**Services:** `apps/website`
**Depends on:** PRD-74 task 5 (page/route rename)
**Approved:** 2026-10-10 (rewrite against apps/website)

## Overview

`apps/website` exists and serves the public site through `fast dev` / `fast
start`. The old spec described a copy of the deleted `apps/rendering-playground`
with a hand-written `server.ts`; none of that is how the app works. What is
there today:

- `package.json` runs `bun fast dev|build|start`; Tailwind v4 comes in through
  `@tailwindcss/postcss`, and `routes/global.css` (`@import "tailwindcss"` plus
  `@source "./**/*.tsx"`) is imported by `routes/_layout.tsx`. There is no
  `server.ts` and no `/global.css` route.
- `routes/_layout.tsx` has the logo, nav links (Home, Docs, Examples, Blog,
  Compare) with `data-active`, a mobile hamburger menu on `state()`, a
  dark/light toggle backed by `routes/theme.ts` (`themeStore`), a search button,
  a search overlay, and a four-column footer.
- The search overlay never opens. A probe on 2026-10-10 pressed Ctrl+K on `/`
  and the overlay stayed `display: none`. The overlay and its panel use
  `onActivate`, which is not a Fast event. A separate bug fix for the modal is
  in flight, so this PRD does not rebuild it.
- Search state (`searchOpen`, `searchQuery`, `selectedIdx`) is local to
  `RootLayout`, and the result list is a hardcoded `SEARCH_ITEMS` array, so
  PRD-42 has no way to feed the docs content into it.
- The footer grid is `repeat(4, 1fr)` at every width. At 375px the probe
  measured `scrollWidth` 1021 on `/`, 985 on `/docs`, 1005 on `/compare` (pages
  add their own overflow, see PRD-41 to PRD-44). "GitHub", "Discord",
  "Twitter", "Changelog" and "MIT License" are plain text, not links.
- The theme toggle only changes the layout and the docs page; the landing,
  examples and compare pages hardcode dark colors.
- No e2e config: `apps/website` has no `playwright.config.ts` and no `e2e/`,
  and the root `test:e2e` script does not run it.

After PRD-74 task 5 the routes are `routes/index.tsx`, `routes/docs/index.tsx`,
`routes/examples/index.tsx`, `routes/examples/<name>/index.tsx`,
`routes/compare/index.tsx`, `routes/blog/index.tsx` and
`routes/blog/[slug]/index.tsx`. Shared non-route modules live under
`_`-prefixed files or folders (`routes/examples/_shell.tsx` already does).

## Decisions

| Question | Decision |
|---|---|
| Build pipeline | `fast dev` / `fast build` / `fast start` with the CSS import in `_layout.tsx`; no `server.ts` |
| Nav links | Home, Docs, Examples, Blog, Compare (Blog was added after the old spec; kept) |
| Theme | Dark by default; the shipped toggle stays in the layout. Whether every page honours it is an open question (see below) |
| Search modal behaviour | Owned by the in-flight modal bug fix, not this PRD |
| Search state | A module-level store in `routes/_ui/search.ts`, imported by the layout, so PRD-42 can register docs entries |
| e2e | Playwright config in `apps/website/playwright.config.ts`, specs in `apps/website/e2e/`, same shape as `apps/starters/blog` (dev server on its own port) |

## Functional requirements

**FR1 Scaffold matches the code.** The app runs with `bun fast dev` from
`apps/website`, every route in the Overview returns 200 with SSR HTML, and the
Tailwind classes used in the layout (`md:hidden`, `hidden md:flex`) are present
in the served CSS.

**FR2 Root layout.** Logo links to `/`. Nav links mark the current section
active (`/` exact, others by prefix). Below `md` the desktop links hide and the
hamburger toggles the mobile list; tapping a link closes it. The theme toggle
flips `themeStore.dark` and the layout colours follow.

**FR3 Responsive footer.** The footer stacks to one column below `sm` and two
below `md`, with no horizontal scroll at 375px caused by the layout itself.
Community and More entries that have no destination are either real links or
removed (open question).

**FR4 Exported search state.** `routes/_ui/search.ts` exports the search store
(`open`, `query`, `selected`) and a `registerSearchItems(items)` function. The
layout reads the store and its items instead of local `state()` and the
hardcoded list; the existing page, primitive and example entries are
registered from there. PRD-42 adds the docs index through the same function.

## Testing

- e2e (new `apps/website/e2e/`): every route returns 200 with its `<h1>`;
  active nav link per route; hamburger opens and closes at 375px; theme toggle
  flips the layout background; footer causes no horizontal scroll at 375px.
- Unit test `apps/website/tests/search.test.ts` for `routes/_ui/search.ts`:
  registering items, filtering by title, section and keywords, dedupe on
  repeated registration.
- Ctrl+K open, Escape close and arrow navigation are asserted by the modal
  bug fix; this PRD adds them to the suite only once that fix lands.

## Search modal status (2026-10-11)

Fixed and merged (`c449e14`): Ctrl/Cmd+K and the Search button open the modal with the input
focused; Escape, an overlay click and choosing a result close it; arrows and Enter navigate. The
cause was app-side (`onActivate` is not a Fast event) on top of three framework bugs fixed in
PRD-84, PRD-87 and PRD-74. `apps/website/e2e/search.spec.ts` covers it (8 tests).

Follow-ups for task 4 (search state for PRD-42), from the review:
- The document keydown listener is never removed; add cleanup so a remount cannot stack it.
- Add a focus trap and return focus to the Search button on close (`aria-modal` is set).
- `aria-selected` on links is invalid: use `role="listbox"` and `role="option"` (or a combobox).
- Enter does a full page load; switch to client navigation.
- The header Search button has dark-only colors and is nearly invisible in light mode (fixed with PRD-42 task 2 and the search modal fix).
- The website e2e config uses `retries: 1` and `reuseExistingServer`; CI should run with 0 retries.

## Open questions

- Theme: make every page honour `themeStore` (a light mode for landing,
  examples, compare), or drop the toggle and ship dark only?
- Footer: link GitHub, Discord, Twitter, Changelog and License to real
  destinations (which URLs?), or remove the entries that have none?

## Out of scope

- Fixing the search modal's events (separate bug fix in flight).
- The blog (`routes/blog/`), SSE (`routes/sse/`, `routes/api.ts`) and WebSocket
  (`routes/ws/`) demo pages, which no website PRD owns. `fast dev` already warns
  that `routes/api.ts` is deprecated (removed in PRD-56).
- Page content: landing (PRD-41), docs (PRD-42), examples (PRD-43), compare
  (PRD-44).
