# PRD - PRD-141: Reactive work made while rendering is cleaned up when that part of the page goes away

**Type:** bug fix and foundation
**Services:** `@fast/core` (reactivity, DOM, hydration, control flow, router Outlet), docs
**Depends on:** PRD-87 task 2 (`For` rows fire `onUnmount`), which lands first
**Approved:** 2026-10-24 (user: "1a", a foundation PRD before PRD-139 so components clean up their queries, `live()`, `channel()` and effects on unmount, hydrated ones included; "2 dispose", the public method is `dispose()`). Rows marked *PM* were decided by the PM on that answer and are open to review.

## Overview

Nothing a component creates is ever cleaned up. Found while starting PRD-139 (2026-10-24):

- `query()` has no dispose; nothing removes it on unmount, and its dependency effect lives for the page's lifetime (`packages/core/src/reactivity/query.ts`).
- Components have no owner: `h()` calls the component once and keeps nothing. `owner.ts` only records the error boundary (PRD-95).
- The only unmount hook is per element (`_onElementUnmount` in `dom/events.ts`). During hydration a component often has no real element to attach to.
- `live()` and `channel()` stop only through a manual `close()`.

So a page that shows and hides a component with a `query()` or `channel()` leaks a request loop, a socket subscription or an effect each time. PRD-139 (shared queries) needs to know when the last user of a key is gone, and cannot without this.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Unit of cleanup | *PM:* a scope per part of the page that can be removed: each control-flow branch (`Show`, `Switch`/`Match`, conditional), each `For` row, each `Outlet` page and layout, `Lazy`, `ErrorBoundary` content, `conditional()`, and the app root. `Portal` content belongs to the part that encloses the `Portal` and goes with it (PM, on task 1 review). Components rendered inside it register with it. Disposing the scope disposes everything registered, innermost first. Components never leave the page on their own, only with one of these, so this covers every unmount without a per-component anchor | A scope per component (needs an anchor element hydration does not have) |
| What registers | `query()`, `live()`, `channel()`, `socket()`, `sse()` consumers, `bind:` subscriptions, `onMount` handlers (run in their element's scope), `compute()` and binding effects created while the scope renders | Queries only |
| Hydration | Hydrated branches, rows and Outlet pages get the same scopes as client-rendered ones, so server-rendered content cleans up identically | Client-rendered only |
| Outside any scope | Module-level `query()` and friends live for the page, as today, and are disposed with `dispose()` (user, 2026-10-24) | |
| Public API | `query(...).dispose()`. `live()` and `channel()` keep `close()`, and a scope calls it. No user-facing `onCleanup` in this PRD (*PM*; PRD-91's out-of-scope line stands) | `close()` on query; `onCleanup` |
| After dispose | A disposed query stops re-running, aborts its in-flight request, and ignores late results; reading its signals still returns the last values | Throw on read |
| Server | No-op: rendering on the server disposes nothing (each request's state already ends with it, PRD-117) | |
| Off switch | None: a bug fix that makes unmount mean unmount | |

## The shape

```tsx
<Show when={open.value}>
  <Comments postId={id} />   {/* its query() and channel() stop when the Show closes */}
</Show>

// Outside any component: dispose by hand.
export const stats = query(loadStats, { key: "stats" });
stats.dispose();
```

## Functional requirements

**FR1 Client-rendered scopes.** Closing a `Show`, switching a `Match`, removing a `For` row, navigating
away from an `Outlet` page, and unmounting a `Lazy` or `Portal` disposes every query, live, channel and
effect created while that part rendered: requests aborted, sockets unsubscribed, effects removed from
their sources.

**FR2 Hydrated scopes.** The same holds for content that came from the server and was hydrated, in
every render mode.

**FR3 `dispose()`.** `query().dispose()` stops re-runs, aborts the in-flight request and ignores late
results; calling it twice is safe.

**FR4 No growth.** Mounting and unmounting a component with a query, a channel and a compute 1000 times
leaves no subscribers, timers or registry entries behind (measured, not assumed).

## Non-functional requirements

- No measurable cost on the `self` suite's update and hydrate scenarios (PRD-79), one run before and after on a quiet machine.

## Testing

- Unit: each scope kind disposes what was created inside it; nested scopes dispose innermost first; module-level queries untouched; `dispose()` semantics; 1000 cycles leave nothing.
- Hydration: a hydrated `Show` branch with a query, closed after hydration, aborts and unsubscribes.
- e2e (dev and prod): toggling a component with a polling query stops its requests (count network calls); navigating away from a page with a channel unsubscribes.

## Migration

- `docs/reactivity/query.mdx`: `dispose()`; when queries stop.
- `docs/realtime/realtime.mdx`: `live()`/`channel()` close on unmount.
- `docs/components/control-flow.mdx`: what removing a branch cleans up.
- PRD-139 depends on this PRD.

## Out of scope

- A user-facing `onCleanup(fn)`.
- PRD-91's per-effect subscriber pruning on re-run (separate bug; this PRD removes effects when their scope goes, PRD-91 when they re-run).
