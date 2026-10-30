# PRD - PRD-80: A page shows fresh data after a change made on another page

**Type:** feature
**Services:** `@fast/core` (query, router), `apps/starters/blog`, `docs/`
**Depends on:** PRD-74 (route `loader`, shipped), PRD-69 FR1 (lazy route modules)
**Approved:** 2026-10-10 (in chat, option A)
**Decided 2026-10-30 (PM, not asked):** the off switch is `export const reload = false`, not `revalidate = false`. `revalidate` stays the ISR timer (PRD-89, ROADMAP-launch.md), so one export name has one meaning.

## Overview

Found by the user-test runbook (`prds/RUNBOOK-user-test.md`, part 4): in the blog template,
like an article, press Back, and the home list still shows the old count until a reload.

The home list and the article come from two separate module-level `query()` instances
(`articlesQuery` in `routes/page.tsx`, `articleQuery` in `routes/articles/[slug]/page.tsx`).
The like handler refetched only the article's own query. A module-level query is created once
per browser session, and nothing re-runs it when its page is shown again.

Fast gives an app two tools today, both too narrow:

- `refetch()` on a query you hold. Every mutation has to know, and import, every query that
  shows the changed data. The template now does this for likes (commit `46fe3d5`,
  `articlesQuery.refetch()` in the like handler). It does not scale: comments, publishing a
  draft and deleting all need their own lists.
- A `key`, but only as the name for handing server data to the browser. Nothing can address a
  query by it.

`docs/reactivity/query.mdx` says so: "no stale time, no background refetch and no invalidation
graph".

PRD-74 replaces module-level route queries with a per-request `loader`. That changes where the
fix belongs: if a route's loader data is fetched again when the route is shown, the reported
case is fixed with no app code. What is left is a page that changes data while it stays open,
and non-route `query()` calls.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| When route data refreshes | **on every navigation to the route, Back included**, showing the previous data while the new data loads | Never (today); only after an explicit invalidate |
| After a mutation on the current page | **`invalidate(key)`** from `@fast/core` re-runs every live query and loader with that key, and marks unmounted ones stale for their next show | Refetch everything on the page after any server call; a full tag graph with stale times (TanStack Query) |
| Keys | reuse the existing `query({ key })` and give `loader` a `key` export; a prefix match (`"articles"` covers `"articles:hello-fast"`) | Separate tag lists per query |
| Off switch | `export const reload = false` on a route keeps today's behaviour (data from the first visit); `query()` without a key cannot be invalidated by key | none |
| Where this lives | its own PRD after PRD-74, not folded into PRD-69 or PRD-74 | Fold refetch-on-navigation into PRD-74 FR5 (the loader) |

On the last row: refetch-on-navigation is a loader behaviour, so PRD-74 could own it. It is
kept here because PRD-74 is already approved and large, and because `invalidate` needs the
loader to exist first.

## The shape

```tsx
// routes/index.tsx
export const key = "articles";
export async function loader() {
  return { articles: listArticles("published") };
}

// routes/articles/[slug].tsx
import { invalidate } from "@fast/core";

async function like(): Promise<void> {
  await fetch(`/api/articles/${slug}/like`, { method: "POST" });
  invalidate("articles"); // this page's data, and home's the next time it is shown
}
```

## Functional requirements

**FR1 Route data refreshes on navigation.** Showing a route by client navigation, Back and
Forward included, runs its loader again. The page keeps the previous `data` until the new one
arrives, so nothing flashes to a loading state.

**FR2 `invalidate(key)`.** Re-runs every mounted query and loader whose key equals `key` or
starts with `key:`, and marks matching unmounted ones stale so FR1 refreshes them. Works in
the browser; a no-op on the server.

**FR3 Off switch.** A route exporting `reload = false` keeps the data from its first load
across navigation; FR2 still refreshes it when its key is invalidated.

**FR4 The blog uses it.** The template's like, comment and publish handlers call `invalidate`
instead of importing other pages' queries; the `46fe3d5` workaround is removed.

## Testing

- Unit tests in `@fast/core`: key and prefix matching, mounted versus stale, no-op on the
  server, previous data kept while refetching.
- e2e in the blog template: like, Back, the home count is current without a reload (the
  existing spec from `46fe3d5`); publish a draft, go home, it is listed; a route with
  `reload = false` keeps its first data.
- `verify:scaffold --only blog` in both modes.

## Migration

- `apps/starters/blog`: handlers move to `invalidate`.
- `docs/reactivity/query.mdx`: the caching row in "Compared with" and the closing paragraph.
- A routing docs page for FR1 and FR3, wherever PRD-74 documents `loader`.

## Out of scope

- Stale times, background polling and refetch on window focus.
- Deduplicating two components that ask for the same data: shipped in PRD-139 (shared queries by key); `invalidate(key)` re-runs the one shared entry.
- Server-side cache invalidation (`@fast/cache`, ISR).
