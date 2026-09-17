# PRD - PRD-48: Middleware

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `@fast/auth`
**Approved:** pending

## Overview

Every protected handler authenticates itself. There is no single place to put a
cross-cutting concern, so adding one means editing every handler and hoping none
was missed — and the one that was missed is the one that matters.

This adds `_middleware.ts`: a file beside routes that wraps everything beneath
it.

```ts
// pages/admin/_middleware.ts
import { type Middleware, redirectResponse } from "@fast/core/server";

const middleware: Middleware = async (ctx, next) => {
  if (ctx.user === null) return redirectResponse("/login");
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;
```

It covers pages, `route.ts` verb handlers and `rpc()` calls, because a boundary
with two security models has one that nobody audits.

## What this replaces

Three mechanisms already intercept a request, which is two more than the job
needs:

| Today | Where | What it does |
|---|---|---|
| `route.guard` (`GuardFn`) | `packages/core/src/router/guards.ts` | Returns a `RedirectResult`. Runs server-side in the Elysia adapter and client-side in `url.ts` |
| `createGuards` | `packages/auth/src/guards.ts` | Returns a `Response`. Written as Elysia before-handlers |
| `pages/api.ts` default export | `packages/cli/src/index.ts` | A global hook taking `(req, server)`. Undocumented |

Middleware becomes the one mechanism. The auth guards are re-expressed as
middleware factories over a single implementation; the other two keep working
behind a deprecation notice.

**Nothing is deleted here.** PRD-56 owns "decide, for each export, promote, move
or remove" before publishing freezes the surface. Removing them in this PRD
would mean touching the same exports twice and making the judgement call in the
PRD that is not chartered to make it.

## The security model, stated first

**Fail closed on load.** A `_middleware.ts` that throws while importing makes the
server refuse to serve every path it covers. `fast dev` shows the error overlay;
`fast start` exits non-zero. Serving `/admin` unguarded because its middleware
failed to load is the one outcome this must never produce, and the default for a
`try`/`catch` around an import is exactly that outcome.

**Selection cannot be influenced by the caller.** A chain is chosen from the
request pathname, or — for RPC — from the registry's record of where the
function was defined. No header, body field or query parameter selects a chain.

**Reserved paths are outside the chain.** `/__studio`, the HMR socket, the
reactivity bridge and static assets never run user middleware. A root middleware
that returns 401 for an unauthenticated caller would otherwise brick the dev
tools, and the first workaround anyone reaches for is to weaken the middleware.

**The RPC endpoint keeps its uniform refusal for unknown ids.** Middleware runs
after `lookupRpc`, so an id that was never registered still gets the same 400 as
a malformed body and never reaches user code.

This does narrow one property PRD-47 tested for. A caller holding a *valid* id
can now distinguish "exists but unauthorised" (whatever the middleware returns)
from "unknown" (400). That is deliberate: ids are opaque hashes that do not
contain the module path, so possessing one already means possessing the client
bundle that embeds it, and a legitimate client has to be told it was refused.
The enumeration resistance that mattered — you cannot discover ids you do not
already have — is unchanged.

## The unit

```ts
type Next = () => Promise<Response>;

/** A middleware may return the response, or nothing if it modified none. */
type MaybeResponse = Response | undefined;

interface MiddlewareContext extends FastServerContext {
  url: URL;
}

type Middleware = (ctx: MiddlewareContext, next: Next) => MaybeResponse | Promise<MaybeResponse>;
```

`ctx` is the same mutable `FastServerContext` object the page render and any
`rpc()` call will later read through `Fast.server`. That is not incidental: it
gives middleware a job nothing else does well. `packages/core/src/rpc/context.ts`
currently ships `session: null` with the comment "Left for the application to
fill", and a root `_middleware.ts` assigning `ctx.session` is the place it gets
filled, once, for every audience.

**One function per file.** Not an array. An array would be a second composition
mechanism sitting beside directory depth, and two mechanisms doing one job is
the failure this PRD exists to remove. A file that wants two concerns imports
two functions and calls them.

## Composition

Parent before child, root outermost:

```
pages/_middleware.ts            wraps
  pages/admin/_middleware.ts    wraps
    pages/admin/users/page.tsx
```

Dynamic segments reuse `convertSegment`, so `pages/users/[id]/_middleware.ts`
covers `/users/anything` and everything below it.

**The chain is selected by path, not by route.** It is resolved before route
matching, so a 404 under a protected prefix still runs that prefix's middleware
— which is what a middleware adding security headers, or refusing an
unauthenticated caller, has to do to be worth having.

The consequence is that `ctx.params` does not exist. Middleware sees `url`, not
route params, because a chain covers paths that no route claims. A middleware
that needs a segment parses `ctx.url.pathname`.

## The `next()` contract

| The middleware | The runner |
|---|---|
| Returns a `Response`, never calls `next()` | Short-circuits. The intended way to redirect or refuse |
| Calls `next()`, returns its `Response` | Ordinary pass-through |
| Calls `next()`, returns `undefined` | Uses the response `next()` produced |
| Returns `undefined`, never called `next()` | 500, naming the file |
| Calls `next()` twice | Throws, naming the file |

The third row is forgiving because forgetting to return a value you did not
modify is harmless. The fourth is loud because it means the request was silently
dropped, and a hung or blank response is the hardest kind of bug to trace back
to its cause. The fifth is loud because downstream would run — and mutate —
twice.

A middleware that throws is caught, logged server-side with its stack, and
answered 500 carrying no stack, no file path and no cause chain. The same
discipline `handleRpcRequest` already applies, for the same reason: a stack
trace describes the shape of the server.

## Where it runs

One call site: the `Bun.serve` fetch in `packages/cli/src/index.ts` that both
`fast dev` and `fast start` share. The `isDev` flag gates how the route table is
sourced, never the dispatch — PRD-38's solution note records what two
hand-synchronised dispatchers cost last time.

## RPC

`/__fast/rpc` is one path for every function, so there is no pathname to select
a chain from. The registry already records each function's `modulePath`
(`packages/core/src/rpc/registry.ts`), so the server maps that to the nearest
`pages/` directory and runs that chain.

- An `rpc()` in `pages/admin/actions.server.ts` runs the `pages/admin` chain.
- An `rpc()` outside `pages/` runs the root chain only.

Server-derived, never client-supplied. The property worth having is that moving
a function into a protected directory protects it, and that forgetting to think
about it leaves you with the root chain rather than with nothing.

## Client navigation

Server middleware cannot see a default client navigation: nav-fetch is opt-in
per route (`navigation === "server"`), so most navigations never reach the
server at all.

The server therefore ships the list of middleware-covered path prefixes in the
bootstrap payload, and the client router forces nav-fetch for those paths
regardless of the route's `navigation` mode. Unprotected routes keep today's
zero-round-trip navigation. The server decides and the client obeys, so there is
no second copy of the policy to drift.

**Redirects need their own shape.** `applyServerNav` expects
`{ html, head, state }` and `fetch` follows a 302 without telling the caller. A
middleware redirect answered as a 302 would hand the client the *login page's*
partial, which would be swapped into the current outlet while the address bar
still showed the protected URL. So on an `X-Fast-Nav: 1` request a redirect is
answered `200 {"redirect": "/login"}` and the client performs a real navigation.
Every other audience gets an ordinary 302.

**A redirect is recognised by shape, not by a marker**: any response carrying a
redirect status and a `Location` header. That way `Response.redirect(...)`,
anything returned by a library, and the `redirectResponse(url)` convenience this
PRD adds all behave identically. A marker type would mean a redirect built the
obvious way silently skipped the rewrite, which is the bug this rule exists to
prevent.

`redirectResponse` is a three-line wrapper over `Response.redirect`, exported
for symmetry with the existing `redirect()` that `GuardFn` uses. It is a
convenience and nothing depends on callers using it.

## Acceptance criteria

- A middleware at a parent directory runs for every route beneath it: pages,
  `route.ts` verb handlers, and `rpc()` calls.
- Returning a `Response` stops the chain. Throwing becomes a 500 with the error
  logged and not exposed.
- A `_middleware.ts` that fails to import makes the paths it covers refuse to
  serve, rather than serve unprotected.
- An unregistered RPC id still answers 400 without running middleware.
- A protected route navigated to on the client reaches the server, and a
  middleware redirect navigates rather than rendering into the outlet.
- Behaviour of `createGuards` is unchanged for existing callers, over the new
  implementation.
- **Both published gap lists lose their middleware entry.** `docs/README.md:62`
  ("No server-side middleware. Every protected handler authenticates itself.")
  and the `| Middleware | None | ` row in `docs/compare/nextjs.mdx:42`. Per the
  roadmap's rule, this PRD is not done until it has deleted its own line from
  both.

## Out of scope

- Deleting `GuardFn`, `route.guard` or the `pages/api.ts` hook. Deprecated here,
  removed in PRD-56.
- Per-route middleware declared in a module export. The directory is the unit.
- Middleware on WebSocket upgrades. The upgrade path does not produce a
  `Response` the chain can wrap, and nothing on the gap list asks for it.
