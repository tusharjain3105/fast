# PRD - PRD-69: Route queries run for the route being visited

**Type:** bug
**Services:** `@fast/core`, `@fast/cli`, `apps/blog`, `apps/starters/blog`
**Approved:** 2026-10-10 (in chat)

## Overview

The docs tell apps to declare a route's `query()` at module level and export
it, so SSR awaits it and serializes the data for hydration. Two bugs follow
from that pattern, and the blog shows both:

- **Every route's queries run on every page load.** The client boot script
  imports every route module eagerly for SPA navigation, and a module-level
  `query()` runs at import. Loading the blog home fires the drafts query and
  the article query with an empty slug. This scales with the route count.
  Pinned by `apps/blog/e2e/eager-route-queries.spec.ts` (`test.fail()`).
- **Param routes SSR "Loading".** A module is evaluated once per process, so a
  module-level query that reads `url` cannot see each request's params.
  Opening `/articles/:slug` directly returns HTML with "Loading" instead of the
  article: bad for SEO, and it is the first template people copy.

Also in scope: `apps/blog` still shows every author's drafts to anonymous
visitors, on `/drafts` and by slug. The blog template fixed this in PRD-62
(`findVisibleArticle`); `apps/blog` was out of scope then.

**Update 2026-10-10:** the route data API (`loader`) moved to PRD-74 task 4, which
lands first. FR2, FR3 and FR5 are met by it; this PRD keeps FR1 (lazy client
route modules) and FR4 (apps/blog drafts). Tasks 1, 3 and 5 left `prd.json`
for the same reason; two tasks remain.

## Functional requirements

**FR1 Only the visited route's queries run.** Loading a page runs the queries of
that route and its layouts, nothing else. Navigating to another route runs that
route's queries then. The eager-route-queries spec flips from `test.fail()` to
a normal passing test.

**FR2 Per-request route data on the server.** A route query that reads URL
params or search params resolves against the request being rendered, for
every request, in `fast dev` and `fast start`. `/articles/:slug` SSR contains
the article title and body.

**FR3 One documented pattern.** The docs show one way to declare route data
that satisfies FR1 and FR2. If that needs a new API instead of module-level
`query()`, the old pattern keeps working for routes without params and the
docs mark it as such. The design is presented for approval before it is
built.

**FR4 apps/blog drafts are private.** `/drafts`, `GET /api/articles/:slug`,
and the like and comment routes return a draft only to its author, matching
the template.

**FR5 Templates use the pattern.** `apps/starters/blog` drops its PRD-62
workaround (the drafts query inside the component) for the FR3 pattern;
`/sync-create-fast` carries it.

## Testing

- e2e: the eager-route-queries spec passes without `test.fail()`.
- e2e in `fast dev` and `fast start`: two direct loads of different
  `/articles/:slug` pages each contain their own article in the server HTML.
- Unit tests in `@fast/core` for whatever FR3 introduces.
- `apps/blog` e2e: an anonymous visitor gets no drafts by list or slug.
- `verify:scaffold --only blog` in both modes.

## Out of scope

- Data loading for non-route components.
