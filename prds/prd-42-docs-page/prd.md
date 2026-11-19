# PRD - PRD-42: Website docs page

**Type:** feature
**Services:** `apps/website`
**Depends on:** PRD-74 task 5 (page/route rename); PRD-40 task 4 (exported search state) for FR5
**Approved:** 2026-10-10 (rewrite against apps/website)

## Overview

`routes/docs/page.tsx` (`routes/docs/index.tsx` after PRD-74 task 5) is a
single, 2066-line page: a sticky sidebar built from a `SECTIONS` array and one
long content column with `Code`, `InlineCode`, `Callout` and `PropTable`
helpers. It honours `themeStore`. What the code shows:

- **Sections shipped (19):** Overview, Getting Started, `state()`, `store()`,
  `compute()`, `query()`, `form()`, `<Show>`, `<For>`, `<Switch>/<Match>`,
  `<ErrorBoundary>`, `<Portal>`, `<Dynamic>`, Events, Routing, Rendering
  Modes, Real-time, Database, Authentication.
- **Missing against the old spec:** no `<Lazy>` section (core exports `Lazy`
  and `lazy`), no API Routes section.
- **Active section follows clicks only.** `activeSection` is set in each
  link's `onClick`. A probe on 2026-10-10 scrolled `#routing` into view and
  the sidebar still marked Overview.
- **No mobile layout.** The sidebar is a fixed `14rem` flex child at every
  width; at 375px the page is 985px wide.
- **Content teaches removed APIs.** Getting Started shows `page.tsx`,
  `route.ts`, `dashboard/layout.tsx` and a `server.ts` entry; Routing says
  "file-based and config-based routing" and documents `guard:` config keys;
  Real-time shows the server side in `route.ts` and `ws.ts`. PRD-74 removes
  the `page`/`route` aliases, `ws.ts` (now `export const socket =
  defineSocket(...)`) and config routing, and adds `loader` and `export const
  path`.
- **Wrong import paths.** Nine samples import from `"fast"`, and the
  Database and Auth samples import from `"fast/db"` and `"fast/auth"`; the
  packages are `@fast/core` and `@fast/auth` (`@fast/db` was removed in PRD-108;
  the database layer is `@fast/core/server`).
- **Search is not a content search.** The layout filters a hardcoded
  `SEARCH_ITEMS` list of titles and keywords (PRD-40); nothing indexes the docs
  text, and results have no highlighting.

The repo also has the reference in `docs/` (`docs/routing/export-based-routing.mdx`,
`docs/server/context-and-api-routes.mdx`, `docs/realtime/realtime.mdx`, ...),
which PRD-74 keeps current. The website page is a separate, condensed text.

## Decisions

| Question | Decision |
|---|---|
| Page shape | One page with anchored sections, as shipped |
| Section list | The 19 shipped sections plus `<Lazy>` and API Routes |
| Routing model taught | PRD-74: file path is the URL, `index` is the only alias, exports decide (default page, method exports, `loader`, `socket`), `export const path` override, `_layout` and `_middleware` only. No config routing |
| Import paths | `@fast/core`, `@fast/core/client`, `@fast/core/server` (which holds `createDb`), `@fast/auth` as the packages export them |
| Active section | Driven by scroll position (IntersectionObserver on the section headings); click still sets it immediately |
| Mobile | Below `md` the sidebar becomes a collapsible "On this page" bar above the content |
| Search index | Built from each section's heading and text, registered through PRD-40's `registerSearchItems`, so the layout modal searches docs content |

## Functional requirements

**FR1 Scroll-tracked sidebar.** Scrolling a section heading to the top of the
viewport marks its sidebar link active; clicking a link still marks it at
once and scrolls to the anchor. Loading `/docs#routing` marks Routing.

**FR2 Mobile.** Below `md` the sidebar collapses into a toggle above the
content; choosing a section closes it. No horizontal scroll at 375px; code
blocks scroll inside their own box.

**FR3 Core content.** Every primitive and component section has a short
explanation and a code sample that compiles against the current exports. Add
`<Lazy>` (and `lazy()`). Fix every import path.

**FR4 Full-stack content on the PRD-74 model.** Getting Started shows the
project tree a current `bun create fast` produces (`routes/index.tsx`,
`routes/_layout.tsx`, no `server.ts`). Routing covers file paths, `index`,
dynamic and catch-all segments, `export const path`, `loader`, `_layout`,
`_middleware` (the server-side check) and client guards as
docs/routing/navigation.mdx documents them. A new API Routes section
covers method exports (`GET`, `POST`, ...) on a route file, `Ctx<P>`, and a
page plus methods on one URL. Real-time shows `live()` with an `sse` method
export and `channel()`/`socket()` with `export const socket =
defineSocket(...)`. No `page.tsx`, `route.ts`, `ws.ts`, `server.ts` or
`guard:` config remains.

**FR5 Content search.** Each section registers one search entry per heading
(and `h3` subheading) with its text. Typing in the modal filters by heading and
body text; arrow keys move the selection, Enter navigates to the anchor, and
the matched substring is highlighted in the result.

## Testing

- e2e `apps/website/e2e/docs.spec.ts`: every `SECTIONS` id has a heading;
  scrolling to `#routing` marks Routing active; `/docs#auth` on load marks
  Authentication; at 375px `scrollWidth` equals the viewport and the section
  toggle opens and closes.
- Unit test `apps/website/tests/docs-content.test.ts`: the docs source
  contains none of `page.tsx`, `route.ts`, `ws.ts`, `server.ts`, `guard:`,
  `from "fast"`, `from "fast/`; every code sample's import specifiers are
  packages that exist in the workspace.
- e2e for search (after the modal fix): typing "defineSocket" finds the
  Real-time section, the match is wrapped in a highlight element, ArrowDown
  plus Enter lands on the anchor.

## Open questions

- Should the website docs keep their own hand-written text, or render from
  the `docs/` reference (`.mdx`) so the two cannot drift? This PRD assumes
  hand-written, as shipped and as the old spec said.
- One long page (as shipped) or one page per section once the content grows?
- Search scope: the website docs page only, or also the `docs/` reference?

## Out of scope

- The search modal's open, close and keyboard events (separate bug fix in
  flight) and the search store itself (PRD-40).
- Rewriting the `docs/` reference (PRD-74 owns its routing pages).
