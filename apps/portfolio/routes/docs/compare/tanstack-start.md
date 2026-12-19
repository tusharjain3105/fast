---
title: "Fast compared with TanStack Start"
---

# Fast compared with TanStack Start

The closest comparison of the three, because TanStack Start is solving the same problem: a full-stack framework where the server and client halves are one typed program.

## The core difference

Type safety at the boundaries.

TanStack Start is built on TanStack Router, and its central claim is that every boundary is typed: route paths, path params, search params, loader data, and server function inputs and outputs. A typo in a route is a compile error, not a 404.

```tsx
// TanStack Start: the destination and its params are checked
navigate({ to: "/riff/$riffId", params: { riffId: "7" } });

// Fast: a string
navigate("/riff/7");
```

Fast's routes are strings and `url.params` is `Record<string, string>`. That is the largest single gap between the two, and it is not a philosophical difference, it is work Fast has not done.

Fast's advantage runs the other way, in the client model: TanStack Start is React, so it re-renders, and everything in the [Next comparison](/docs/compare/nextjs) about `useMemo`, dependency arrays and hook rules applies here too.

## Feature by feature

|                         | Fast                                                                          | TanStack Start                                                       |
| ----------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Rendering               | Fine-grained, no virtual DOM                                                  | React, virtual DOM                                                   |
| Component executions    | Once per mount                                                                | Once per state change                                                |
| Typed routes            | No                                                                            | Yes                                                                  |
| Typed path params       | No                                                                            | Yes                                                                  |
| Typed search params     | No, `Record<string, string>`                                                  | Yes, validated per route                                             |
| Server functions        | `rpc()` in a `.server.ts`, typed, runs directory middleware                   | `createServerFn()`, stable, typed, with middleware                   |
| Data fetching           | `query()` with an SSR key                                                     | Route loaders plus TanStack Query                                    |
| Client cache            | None                                                                          | TanStack Query: stale time, dedupe, invalidation, background refetch |
| Routing                 | `routes/`, exports classify                                                   | `routes/`, filename encodes the path                                 |
| Page and API at one URL | Yes                                                                           | No                                                                   |
| Layouts                 | `_layout.tsx` with `<Outlet />`                                               | Route components with `<Outlet />`                                   |
| Streaming               | No                                                                            | Yes                                                                  |
| Forms                   | `form()` in core                                                              | TanStack Form, separate package                                      |
| WebSockets              | Built in                                                                      | Not built in                                                         |
| SSE                     | `sse()` with heartbeat and replay                                             | Hand-rolled                                                          |
| Database                | `createDb` on `bun:sqlite`, CLI migrations, Studio panel; any ORM is your own | Bring your own                                                       |
| Auth                    | Bundled with UI components                                                    | Bring your own                                                       |
| Cache (server)          | `@fast/cache`                                                                 | Bring your own                                                       |
| Bundler                 | Bun native                                                                    | Vite                                                                 |
| Runtime                 | Bun only                                                                      | Node and edge                                                        |

## Where TanStack Start is ahead

**Typed everything.** Routes, params, search params, loader data. Search params in particular are validated per route, so `?tab=hot` is parsed into a typed value with a schema rather than read as a string and hoped about. This catches a category of bug Fast cannot currently catch.

**`createServerFn` composes middleware per function; Fast's `rpc()` does not.** Both are shipped, both are typed end to end. TanStack's composes middleware onto a server function and works from loaders as well as event handlers. Fast's [`rpc()`](/docs/server/server-functions) posts to one allowlisted endpoint and runs the `_middleware.ts` chain of the directory it was defined in. A `.server.ts` module cannot live under `routes/` today, so in practice that is the root chain, and per-function policy still lives in the function.

**TanStack Query is a real cache.** Stale time, request deduplication, background refetch, an invalidation graph, devtools. Fast's `query()` is one fetch with lifecycle signals: it does not deduplicate two components asking for the same thing and has no invalidation model.

**Route loaders with built-in caching** run before the route renders and are cached across navigations, so going back to a route is instant. Fast's `query()` re-runs.

**Streaming and Vite.** Same points as the other comparisons.

## Where Fast is ahead

**The update model.** Fine-grained beats re-rendering for interactive pages, and everything in the Next comparison applies.

**Batteries.** TanStack Start takes no position on database, auth, sessions, server cache or real-time. That is a defensible product choice and it means a new project makes five decisions before writing a feature. Fast makes them for you.

**Real-time.** Same as everywhere else: WebSockets as a route type, SSE with replay, a reconnecting client.

**Page and API from one file.** TanStack Start separates them.

**Forms in core** rather than as a separate package, with per-field signals so a keystroke costs one text node.

## Choosing

These two are aimed at the same target and the choice is close.

Choose TanStack Start when type safety across the boundary is the priority, when you want a mature client cache, when you need server functions today, or when the team is React-fluent.

Choose Fast when the client update model matters more than the type model, when real-time is a requirement, when you want the database, auth and cache decisions made for you, and when Bun is acceptable.

The direction of travel is worth stating: Fast's server functions design borrows TanStack Start's shape deliberately, and typed routes are the obvious next thing to take from it. Where Fast is behind here, it is behind on work that is understood rather than on a disagreement about what is right.
