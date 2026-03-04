# PRD-13: query() Primitive

## Overview
`query()` is the async counterpart to `compute()`. It accepts an async function, auto-tracks reactive dependencies, re-runs when deps change, and exposes a discriminated union result `store()`. Cancelled in-flight requests via `AbortController` when deps change.

## API Design

```ts
const user = query(() => fetchUser(Fast.url.params.id))

user.data     // T | null
user.loading  // boolean
user.error    // Error | null
user.state    // 'idle' | 'loading' | 'success' | 'error'

user.refetch()         // manual re-trigger
user.mutate(newData)   // optimistic update
```

## Behaviour
- `query()` registers itself on the reactive tracking stack before running the getter, collecting all signal reads as dependencies
- On initial call, sets `state: 'loading'`, `data: null`, `error: null`, then awaits the async getter
- On success, sets `state: 'success'`, `data: T`, `error: null`
- On error, sets `state: 'error'`, `data: null`, `error: Error`
- Stale-while-revalidate: when a dep changes, keeps existing `data` visible and sets `state: 'loading'` during re-fetch
- `AbortController` signal is passed to the getter; a new dep change aborts the previous fetch
- `refetch()` manually re-triggers the getter using the current dep values
- `mutate(data)` sets `data` optimistically; if subsequent refetch fails, reverts to pre-mutate data
- During SSR, `query()` is awaited synchronously as part of `renderToString()`; result is serialized into the HTML for client reuse

## Constraints
- The getter must accept an `AbortSignal` as its argument (or via closure) for cancellation to work
- `query()` is not suitable for mutations — use `form()` or direct event handlers for write operations
- Circular query dependencies (query A re-triggering query B which re-triggers A) throw at runtime
- On the client, previously serialized SSR data hydrates the initial `state: 'success'` without re-fetching

## Relationships
- compute() (PRD-03) provides the tracking context stack that query() reuses for dependency detection
- store() (PRD-02) backs the result object (`data`, `loading`, `error`, `state`)
- SSR pipeline (PRD-11) short-circuits fetch() for local routes and awaits query() during renderToString()
- ErrorBoundary (PRD-05) catches query() rejection errors propagated from the result store
- form() (PRD-14) is the counterpart for write/mutation operations
