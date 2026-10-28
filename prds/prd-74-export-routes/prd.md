# PRD - PRD-74: Routes are files, exports decide what they serve

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, `@fast/compiler`, `create-fast`, apps, docs
**Approved:** 2026-10-10 (all decisions as proposed)

## Overview

PRD-38 already classifies a route by its exports: under `pages/`, a file with
a default export is a page, a file exporting `GET`/`POST`/... handles those
methods, and the URL comes from the file path (`pages/users/[id].tsx` is
`/users/:id`). Three things still contradict the model the user wants:

- `page`, `route` and `index` are aliases that add no URL segment, and every
  app, template and most docs still use `page.tsx` and `route.ts`, so the
  framework reads as Next.js-style magic filenames.
- WebSockets are still a magic filename (`ws.ts`), with their own scanner.
- There is no way to give a route a URL other than its file path.

The scanner also imports every module to read its exports, on every dev
request, which is part of PRD-69's root cause.

## Decisions

| Question | Decision |
|---|---|
| URL source | File path by default; `export const path = "/u/:id"` overrides it |
| Special files | `_layout` and `_middleware` only; any `_`-prefixed file or folder is not a route |
| Filename aliases | `index` only. `page` and `route` stop being aliases |
| Route data | `export async function loader(...)`, per request (folded in from PRD-69) |
| Migration | Big bang: no users, so no dual support |
| 404 and error pages | `NotFound` and `ErrorPage` exports of `_layout`, not new special files (PRD-70 FR4 and Review log) |
| Context and errors | This PRD lands a minimal `Ctx` (`params`, `query`, `url`, `request`, `locals`) and `error()`/`HttpError`, because `loader`, `upgrade` and handlers need them; PRD-70 FR1 and FR4 extend them (FR7) |

## Review log

| Comment | Decision | Where |
|---|---|---|
| Order of `Ctx` and `error()` between 74 and 70 (2026-10-10) | 74 lands the minimal `Ctx` and `error()`/`HttpError`; PRD-70 FR1 and FR4 extend them | Decisions, FR7 |
| One `LoaderArgs` field list (2026-10-10) | FR5 holds the canonical list (`params`, `query`, `url`, `request`, `locals`); PRD-70 FR1 and FR7 add `requestId`, `ip`, `startedAt`, `timeline`, `cookies` and `session` on top | FR5 |
| PRD-50 retired (2026-10-10) | Its route map and typed params are delivered here (FR6); typed `navigate()` and `<a href>` checking move to PRD-73 | FR6 |
| Review doc comments (2026-10-11): self-derived types, typed `publish`, lazy body, `[id]` in `path`, prerendering | Follow-ups, not in this PRD: PRD-88 (types, topics, body, `path` syntax) and PRD-89 (prerendered and query loaders). A1 (server-nav query fix) and B1 (merge `main`, then merge locally) chosen | `review.md`, PRD-88, PRD-89 |

## The shape

```tsx
// pages/users/[id].tsx  ->  /users/:id
export async function loader({ params }: LoaderArgs<"/users/[id]">) {
  return { user: await findUser(params.id) };
}
export default function UserPage({ data }: PageProps<typeof loader>) { ... } // HTML
export async function GET({ params }: Ctx<"/users/[id]">) { ... }             // JSON
export async function PUT({ params, body }: Ctx<"/users/[id]">) { ... }
export const socket = defineSocket({                                          // WebSocket
  upgrade(ctx) { ... }, open(ws) { ... }, message(ws, data) { ... }, close(ws) { ... },
});

// pages/legacy-profile.tsx  ->  /u/:id
export const path = "/u/:id";
export default function Profile() { ... }

// pages/index.tsx -> /     pages/blog/index.tsx -> /blog     pages/_layout.tsx, pages/_ui/*: not routes
```

## Functional requirements

**FR1 Static export analysis.** The route table is built by parsing each
file's exports (oxc), not importing it. Dev rescans only changed files. A file
under `pages/` with none of `default`, a method, `loader`, or `socket` is not a
route.

**FR2 Path override.** `export const path` must be a string literal starting
with `/`, using `:name` and `*` segments. Two files resolving to the same URL
and capability fail at startup naming both files, as today. Typed params
follow the override.

**FR3 `socket` export.** Replaces `ws.ts`. A route file may serve a page,
methods and a socket on one URL. `defineSocket({ receive, send, upgrade, open,
message, close })`: `receive` and `send` are optional Standard Schemas that type
and validate messages both ways; `upgrade(ctx)` may throw `error(401)` to
refuse, and its return value becomes the typed `ws.data`. `publish(topic, data)`
works from any handler, loader or rpc. The browser gets `socket(path)`, typed
from the route map, with reactive `status` and `last`, and reconnect with
backoff (see PRD-70 block 8).

**FR4 No `page`/`route` aliases.** Only `index` adds no segment. A file named
`page.tsx` or `route.ts` serves `/…/page` and `/…/route`, and dev prints a
one-line hint the first time it sees one. Every app (riffline, blog, playground,
website, starters), create-fast template, doc page, and PRODUCT.md moves to the
new names.

**FR5 `loader` export.** Called per request with `{ params, query, url,
request, locals }`, awaited, serialized for hydration, and passed to the page as `data`.
Navigating between two URLs of the same route remounts the page.
A module-level exported `query()` keeps working for routes without params;
the docs mark `loader` as the route data pattern (PRD-69 FR3). The starters
drop their in-component data workaround for `loader` (PRD-69 FR5).
These five fields are the canonical `LoaderArgs` list; PRD-70 FR1 and FR7
extend it with `requestId`, `ip`, `startedAt`, `timeline`, `cookies` and
`session`.

**FR6 Route map types.** `fast dev` and `fast build` generate a route map from
file paths and `path` exports. `Ctx<P>`, `LoaderArgs<P>` and `socket(P)` accept
only paths in the map; params are typed from it, catch-alls as `string[]`.
Plain `Ctx` (no path) stays valid when params are not needed (PRD-70 Review
log). This delivers PRD-50's route map and typed params; typed `navigate()`
and `<a href>` checking against the map are PRD-73's.

**FR7 Minimal context and errors.** Method handlers get a `Ctx` with
`params`, `query`, `url`, `request` and `locals` (plus today's `body`), and
`error(status, message?)` returns a throwable `HttpError` that `upgrade`,
`loader` and handlers use to answer with that status. PRD-70 FR1 extends the
context and PRD-70 FR4 extends `error()` (`details`, `NotFound`/`ErrorPage`,
`onError`); nothing here is replaced by them.

## Testing

- Scanner unit tests: classification by parsed exports, `index`, `_` skip,
  `path` override, conflicts, no module imports during scan.
- CLI tests: socket upgrade refusal, loader per request in dev and start.
- e2e: riffline, blog, starters and the website pass after the rename;
  PRD-69's article spec passes on the loader.
- `verify:scaffold` full matrix.

## Out of scope

- Config-based routing (PRODUCT.md's route config objects).
- Route groups or parallel routes.
