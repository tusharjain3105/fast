---
title: "query"
---

# query

Reactive async data, with a server-to-client handoff.

## API

```ts
function query<T>(
  getter: (signal: AbortSignal) => Promise<T>,
  options?: QueryOptions,
): QueryResult<T>;

interface QueryOptions {
  key?: string; // names the data: the server-to-browser handoff, and sharing
  share?: boolean; // false: keep the key for the handoff only, fetch on its own
}

interface QueryResult<T> {
  readonly data: State<T | null>;
  readonly loading: State<boolean>;
  readonly error: State<Error | null>;
  readonly status: State<QueryStatus>;
  refetch(): void;
  mutate(newData: T): void;
  dispose(): void;
  readonly _ssrPromise: Promise<void> | null; // the SSR pipeline awaits this
  readonly _ssrKey: string | undefined;
}
```

Import from `@fast/core`.

| Member            | Purpose                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| `data`            | The resolved value, or `null` before the first success                                                                |
| `loading`         | True while a fetch is in flight                                                                                       |
| `error`           | The rejection, or `null`                                                                                              |
| `status`          | The same information as a single discriminant                                                                         |
| `refetch()`       | Runs the getter again. Does nothing once the query is disposed                                                        |
| `mutate(next)`    | Writes `data` directly, for optimistic updates, then refetches in the background. Once disposed it only writes `data` |
| `dispose()`       | Stops the query for good: see [when a query stops](#when-a-query-stops)                                               |
| `signal` argument | An `AbortSignal` that fires when a newer fetch supersedes this one                                                    |

Two behaviours that are not visible in the signature:

- **Dependency tracking.** The getter runs inside a tracked scope, so reading a `state()` or `store()` property inside it makes the query re-run when that value changes. This is how a search query follows its search term with no wiring.
- **Stale while revalidate.** A re-run sets `loading` to true but leaves `data` alone, so the previous result stays on screen until the new one arrives. `loading` starts as `true`, before the first fetch resolves.

## Why

Two problems.

The first is the ordinary one: async data needs loading and error states, and hand-rolling them per call site produces four signals and a race condition every time. `query()` gives you the four signals and cancels the superseded request through the `AbortSignal`.

The second is specific to server rendering, and it is the reason `key` exists. On the server the getter runs immediately and `_ssrPromise` is exposed so the render pipeline can await the data before calling `renderToString`. Without a key, the client then starts from `data === null` and fetches again, so its first render produces a different tree than the server's.

That divergence is worse than a flash of loading state. Hydration ids are allocated in render order. One extra or missing node shifts every id after it, and the layout, which renders last, absorbs the whole accumulated drift: its event handlers bind to the wrong nodes or to nothing at all. The symptom looks like a broken layout, and the cause is a query three components up. This was a real bug in this repo and it took a long time to find.

With `key`, the server serialises the result into the page's hydration state and the client adopts it synchronously at construction. Same data, same tree, same ids.

A key names one piece of data. Two queries with the same key are the same data, and they share one request and one result: see [sharing by key](#sharing-by-key).

## How to use

```tsx
const riffs = query(() => fetch("/api/riffs").then((r) => r.json()), { key: "riffs" });

<Show when={riffs.loading}>Loading…</Show>
<For each={compute(() => riffs.data.value ?? [])}>{(r) => <Riff riff={r} />}</For>
```

Give every query used during SSR a key. A query that only ever runs after a user interaction does not need one, because the server never rendered it.

The server awaits a `query()` exported at module level from a page file. One made inside a component is started but not awaited: the server HTML shows its loading state and the browser fetches. A module-level query runs once per request, in `fast dev` and `fast start` alike, with that request's `url`, and each request reads its own result; it does not run at startup. Its keyed result goes into that page's hydration state. A loader is still the place for data that needs the request itself (cookies, the session). See [server and shared state](/docs/reactivity/server-and-shared-state).

In the browser a module-level query runs when its page's module is imported, which is when that page is first loaded or first visited by a client navigation, and never on another page. Two pages that share data import it from a module of its own rather than from each other's page file: importing another page's module runs its queries too.

Use the signal for anything cancellable:

```tsx
const results = query(
  (signal) => fetch(`/api/search?q=${term.value}`, { signal }).then((r) => r.json()),
  { key: "search" },
);
```

### Sharing by key

Two components that call `query()` with the same `key` make one request and read one result:

```tsx
function Header() {
  const user = query(() => fetch("/api/me").then((r) => r.json()), { key: "me" });
  return <span>{user.data.value?.name}</span>;
}
function Sidebar() {
  const user = query(() => fetch("/api/me").then((r) => r.json()), { key: "me" });
  return <Show when={user.data.value}>{(u) => <Avatar src={u.avatar} />}</Show>;
}
```

- `data`, `loading`, `error` and `status` read the same values in both.
- `refetch()` or `mutate()` on either acts on the shared result, so both update.
- The first live query's getter is the one that runs, and what it reads re-runs the request for all. If that query goes, the next re-run uses the next one's getter.
- In the browser the result is shared while at least one query with the key is live. Disposing one leaves the request running for the rest; disposing the last aborts a request in flight and forgets the key, so the next query with it fetches fresh. Nothing is cached after that.
- On the server, queries with one key share one run within a request and write one hydration entry. Two requests never share, and code outside a request (module init, a build) does not share either. A component's query whose key matches an awaited module-level query renders that query's data on the server.
- In the browser every sharing query adopts the server's result for the key, with no fetch. That happens once per page load: after the last query on the key goes, the next one fetches.

Data that depends on a param puts the param in the key: `` `article:${id}` ``. A key without a query sharing it costs nothing, and a query without a key never shares.

Same key means same data, so two different getters under one key are a bug. `fast dev` warns, naming both call sites, when a second query on a key has a getter with different source from a different call site. Two copies of one component never warn.

To keep a key for the server-to-browser handoff only, and fetch on its own, pass `share: false`:

```ts
const local = query(loadDraft, { key: "draft", share: false });
```

### When a query stops

A query made while a component renders belongs to the part of the page that component sits in: a `<Show>` or `<Switch>` branch, a `<For>` row, an `Outlet` page or layout, a `<Lazy>`, or the app root. When that part goes (the branch closes, the row is removed, the user navigates to another page) the query is disposed with it. The same holds for content the server rendered and the browser hydrated. Nothing to write.

A query made outside every component, at module level, lives as long as the page. Stop it by hand with `dispose()`.

Disposing a query:

- stops it re-running when what its getter read changes;
- aborts the request in flight through the getter's `AbortSignal`, and ignores a result that arrives anyway;
- keeps `data`, `error` and `status` at their last values, still readable. `loading` turns false; a re-run that was in flight is dropped, so `status` and `error` go back to what the last settled run left (`"loading"` if none ever settled);
- makes `refetch()` a no-op, and `mutate(next)` a plain write with no background refetch.

Calling `dispose()` twice is safe, and so is disposing by hand a query its part of the page disposes later. On the server it does nothing: each request's run already ends with the request.

Optimistic updates go through `mutate`, with `refetch` as the reconciliation:

```ts
riffs.mutate([newRiff, ...(riffs.data.peek() ?? [])]);
await post("/api/riffs", newRiff);
riffs.refetch();
```

## Compared with

|                          | Fast                                                                     | Next.js                                                 | Astro                           | TanStack Start                              |
| ------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------- | ------------------------------- | ------------------------------------------- |
| Server fetch             | `query()` runs on the server, pipeline awaits `_ssrPromise`              | `async` Server Component, or `fetch` with cache options | Frontmatter `await` in `.astro` | Route `loader`                              |
| Client fetch             | Same `query()`                                                           | `useEffect`, SWR, or TanStack Query                     | Island's own                    | TanStack Query, built in                    |
| Server-to-client handoff | `key`, serialised into `#fast-state`                                     | RSC payload streams the rendered output                 | No handoff; islands refetch     | Loader result is dehydrated and rehydrated  |
| Caching                  | No cache; queries with one `key` share one request and result while live | `fetch` cache and `revalidate`                          | None                            | Full cache with stale time and invalidation |
| Cancellation             | `AbortSignal` argument                                                   | Manual                                                  | Manual                          | Built in                                    |
| Stale while revalidate   | Yes, `data` is retained across a re-run                                  | Via `fetch` cache                                       | No                              | Yes, configurable                           |

TanStack Start is the strongest of these, because TanStack Query is a mature cache and Fast's `query()` is not a cache at all. Fast gives you one fetch with lifecycle signals and a correct hydration handoff, and two components asking for the same key share that one fetch while either is on the page. It keeps nothing after the last one goes, and it has no stale time, no background refetch and no invalidation graph. If you need those, you currently build them on top or reach for `@fast/cache` on the server side.

Next's approach avoids the handoff problem entirely by not having one: an async Server Component renders on the server and the client receives the rendered output, so there is no second fetch to reconcile. That is genuinely simpler, and the cost is the RSC model itself, with its two kinds of component and its serialisation rules at every boundary.

Astro sidesteps it too, by making the frontmatter server-only and leaving client fetching to whatever island framework you chose.

## Examples

A page query, keyed for SSR:

```tsx
export default function HomePage() {
  const feed = query(() => loadFeed(), { key: "home-feed" });
  return (
    <Show when={compute(() => feed.data.value !== null)} fallback={<p>Loading the feed…</p>}>
      <For each={compute(() => feed.data.value ?? [])}>{(riff) => <RiffCard riff={riff} />}</For>
    </Show>
  );
}
```

Error handling off the `error` signal:

```tsx
<Show when={compute(() => feed.error.value !== null)}>
  <p className="notice notice-error">{compute(() => feed.error.value?.message ?? "")}</p>
</Show>
```

Search-as-you-type, where each keystroke aborts the previous request:

```tsx
const term = state("");
const results = query(
  (signal) =>
    fetch(`/api/search?q=${encodeURIComponent(term.value)}`, { signal }).then((r) => r.json()),
  { key: "search" },
);
```

Reading `term.value` inside the getter makes the query re-run when the term changes, because the getter is tracked like any other reactive scope.

A component's query stops on its own when the component leaves the page:

```tsx
<Show when={open}>
  <Comments postId={id} /> {/* its query() stops when the Show closes */}
</Show>
```

A module-level query is stopped by hand:

```ts
export const stats = query(loadStats, { key: "stats" });

// Later, once nothing needs it:
stats.dispose();
stats.data.value; // still the last result
```
