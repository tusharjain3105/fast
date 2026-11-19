# PRD - PRD-139: Two `query()` calls with the same key share one request and one result

**Type:** feature
**Services:** `@fast/core` (reactivity), docs
**Depends on:** PRD-141 (scopes that dispose queries on unmount; found missing when task 1 started, 2026-10-24). Coordinates with PRD-80 (`invalidate(key)`), which reuses the same keys
**Approved:** 2026-10-23 (user: "a", share in-flight and result by key, browser across mounted components, server per request, opt-in by key). Rows marked *PM* were decided by the PM on that answer and are open to review.

## Overview

Two components that call `query()` for the same data each fetch it. `key` today is only the
hydration name (`packages/core/src/reactivity/query.ts`, `QueryOptions.key`), and its doc comment
asks for keys to be unique across a document, because a second query with the same key would
overwrite the first's hydration state. The docs say it plainly (`docs/reactivity/query.mdx`,
"Compared with"): `query()` "does not deduplicate two components asking for the same thing".
TanStack Query and SWR both do; it is the main gap against them that does not need a full cache.
What does exist: one query re-running aborts its previous run, `@fast/cache` shares in-flight
loads on the server, and route prefetch is Set-deduplicated. PRD-80 lists this deduplication as
out of scope; this PRD takes it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| What is shared | Queries with the same `key` share one in-flight request and one result: `data`, `loading`, `error`, `status` read the same values (user, 2026-10-23: a) | Share the request only; share nothing |
| Opt-in | Sharing needs a `key`. A query without one behaves as today (user: a) | Share by getter identity |
| Browser scope | One entry per key while at least one query with that key is live: not yet disposed by its PRD-141 scope or by `dispose()`. When the last one goes, the entry and any in-flight request are dropped; the next query with that key fetches fresh (*PM*) | Keep results for a cache time (that is a cache, PRD-80 and later) |
| Server scope | Per request: queries with the same key in one request share one run and one hydration entry. Never shared across requests or visitors (user: a) | Process-wide (would leak data between visitors) |
| Which getter runs | The first live query's getter, and its reactive dependencies drive re-runs for all. Same key means same data: two queries that pass different getters under one key are a bug, and `fast dev` warns when a second query's getter is a different function from a different call site (*PM*) | Run each getter and merge |
| `refetch()` and `mutate()` | On any sharing query they act on the shared entry, so every reader updates (*PM*) | Per instance |
| Cancellation | A running request is aborted only when the last query sharing it is gone, or when a re-run replaces it (*PM*) | Abort when any one unmounts |
| Hydration | One state entry per key, read by every sharing query on the client; the "keys must be unique" rule in the `key` doc comment becomes "a key names one piece of data" (*PM*) | |
| Key shape | A string, fixed when the query is made, as today. Data that depends on a param uses it in the key (`` `article:${id}` ``) (*PM*) | A reactive key function (later, with PRD-80) |
| PRD-80 | `invalidate(key)` (PRD-80) re-runs the one shared entry; its "Out of scope: deduplicating two components" line moves here | |
| Off switch | Opt-in by `key`; `share: false` on a query keeps the key for hydration only and fetches on its own, as today | None |

## The shape

```tsx
// Both components read one request and one result.
function Header() {
  const user = query(() => fetch("/api/me").then((r) => r.json()), { key: "me" });
  return <span>{user.data.value?.name}</span>;
}
function Sidebar() {
  const user = query(() => fetch("/api/me").then((r) => r.json()), { key: "me" });
  return <Show when={user.data.value}>{(u) => <Avatar src={u.avatar} />}</Show>;
}

// Hydration key only, its own request, as today.
const local = query(loadDraft, { key: "draft", share: false });
```

## Functional requirements

**FR1 One request, one result, in the browser.** Two or more live queries with the same key make one
request; all read the same `data`, `loading`, `error` and `status`; a re-run triggered by the first
query's dependencies, `refetch()` or `mutate()` on any of them updates all. Removing all of them
aborts an in-flight request and drops the entry; a later query with the key fetches.

**FR2 Per request on the server.** Within one request, queries with the same key share one run and
write one hydration entry; two concurrent requests never share. Hydration on the client gives every
sharing query the server's result with no client fetch.

**FR3 Off switch and warnings.** A query without a key, or with `share: false`, behaves exactly as
before (existing query tests unchanged). `fast dev` warns, naming both call sites, when two queries
share a key with getters from different call sites.

## Non-functional requirements

- No cost for queries without a key: no map lookup on their path.
- No growth: entries are removed when their last query goes (a test mounts and unmounts 1000 times
  and checks the map is empty).

## Testing

- Unit (`packages/core/tests/reactivity/query.test.ts` or a new `query-shared.test.ts`): one fetch for
  two queries, shared signals, refetch and mutate propagate, abort only on last removal, entry
  dropped, re-run on the first query's dependency, `share: false`, no key, dev warning.
- SSR: two queries with one key in one request make one call and one state entry; two overlapping
  requests with the same key get their own data (reuse PRD-77 task 1's overlapping-render harness).
- e2e (dev and prod): a fixture page with two components on one key: one network request on first
  load and on client navigation to it, both show the data, a refetch button in one updates both.

## Migration

- `docs/reactivity/query.mdx`: a "Sharing by key" section, the "Compared with" Caching row and the
  closing paragraph, and the `key` doc comment in `query.ts`.
- `prds/prd-80-fresh-data-after-a-change/prd.md`: the out-of-scope line points here.
- `docs/README.md` known gaps, if it lists deduplication.

## Out of scope

- Stale times, cache time after the last query goes, refetch on focus or interval (TanStack-style
  cache; option c, not chosen).
- Reactive keys.
- Sharing `loader` results between routes (PRD-80 and PRD-74 own loaders).

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-24 | Task 1 found queries are never disposed and components have no cleanup scope | Foundation PRD-141 first; the method is `dispose()` (user: 1a, dispose) | Depends on, Decisions "Browser scope" |
| 2026-11-05 | Task 1: whose getter runs once the first query goes; `mutate()` after `dispose()` | The first live query's getter at re-run time; `mutate()` on a disposed member still writes the shared entry while others are live (PM, not asked) | Solution note |
| 2026-11-05 | Task 3: the spec's own Header/Sidebar example has two call sites, so "different call sites" alone would warn on it | Warn only when call sites differ and the getters' source text differs (PM, not asked) | Solution note |
| 2026-11-05 | Review: `_isDev()` was true in every browser, so dev warnings shipped to production | Every client build defines `process.env.NODE_ENV`; servers read it at run time (PM, not asked) | Solution note |
| 2026-11-05 | Re-review: the production client then used Bun's `jsx`, which passed `children: []` where `jsxDEV` passes `undefined` | `jsx`/`jsxs` give the same children as `jsxDEV` (PM, not asked) | Solution note |
