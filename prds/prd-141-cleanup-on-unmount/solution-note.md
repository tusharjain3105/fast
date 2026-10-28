# PRD-141 solution note

## What shipped

- **Cleanup scopes (task 1).** `packages/core/src/reactivity/cleanup.ts`: a stack of scopes; a scope joins its parent only when something registers. Disposing a scope disposes inner scopes first (newest first), then its own work (last registered first); twice is safe; one throwing cleanup does not stop the rest; nothing registers on the server. Opened by each `Show` branch, `Switch`/`Match` case, `conditional()`, `ErrorBoundary` content, `For` row (disposed in `removeRow()`; key-learning copies disposed at once), `Outlet` page and layout, `Lazy`, and the `mountApp` root. `Portal` content belongs to the part enclosing the `Portal`. Registered: `query()` (abort, ignore late results, stop re-running), `live()`/`channel()`/`socket()` (`close()`), `compute()` (effect removed from every source it joined, via `_trackInto`/`noteSource`/`unlinkEffect`), `bind:` subscriptions, and `h()`/control-flow subscriptions; `onMount` runs in its element's scope; each compute run gets its own scope. Disposed computes ignore pending notifies; `state` subscribers are records with an active flag checked at flush.
- **Hydrated content (task 2).** During hydration `h()` records the current scope with each element's bindings and reactive text, and hydration attaches them inside it; `hydrateApp()` gets a root scope; server-navigation partials render into a fresh Outlet scope swapped in only when inserted; PPR holes hydrate into their `<Dynamic>`'s scope, skipped when it is gone; `isScopeGone()`.
- **Public `query().dispose()` (task 3).** Stops re-runs, aborts the request in flight (also a `mutate()` background refetch), ignores late results, keeps values readable, `loading` false with the last settled status and error; twice is safe; no-op on the server. After dispose `refetch()` does nothing and `mutate(x)` only writes `data`.
- **Docs:** `docs/reactivity/query.mdx`, `docs/realtime/realtime.mdx`, `docs/components/control-flow.mdx` (also the PRD-87 note that a hand-appended `Show` fires no `onMount`, and that removing hand-appended nodes disposes nothing).

## Decided

| Decision | By |
|---|---|
| A foundation PRD before PRD-139; the method is `dispose()` | user, 2026-10-24 |
| Scope per removable part, not per component | PM |
| `onMount` runs in its element's scope | PM, on task 1 review |
| A query disposed mid-flight restores its last settled status and error | PM, on task 1 review |
| `socket()` also registers; user `.subscribe()` calls are not auto-unsubscribed | implementer, kept |
| `Portal` content goes with its enclosing part | PM |

## What running it found

- Before this PRD nothing a component created was ever cleaned up: every toggled `query()`, `channel()` and compute leaked.
- Review caught: `bind:` never disposed, a disposed compute running once from a pending batch flush, `state` subscribers firing after disposal (nested `Show` building into detached DOM), a query left at `status: "error"` with a null error.
- `For` renders every item on each update to learn keys; the copies are now disposed at once, but a row with a `query()` starts and aborts a request per update (PRD-94).
- Lazily created shared state made during render joins the first scope that renders it (Fast's active-link updater had to move outside scopes; user code is PRD-139's job).
- Not fixed: with devtools on, a disposed query or compute stays in the devtools graph until GC; a PPR hole gone before its patch lands keeps its `document` listener; hot-reload rebuilds run outside a scope (dev only).

## Counts

- `bun run test`: 3996 pass, 15 skip, 0 fail. `bun run check`: clean. `CI=1 bun run test:e2e`: 216, 22, 75, 34 passed.
- FR4: 1000 mount and unmount cycles (client `Show`, `mountApp`, hydrated) leave 0 subscribers, requests, sockets, timers, holes and scopes; heap flat over 11,000 more cycles.
- `self` benchmark, two back-to-back pairs against `main` d9c22e7 at load under 4: update and hydrate within run-to-run spread; client bundle +634 B gzip.
