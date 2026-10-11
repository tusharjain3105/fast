# PRD-74 solution note

## What shipped

- FR1: `pages/` is read by parsing each file's exports (oxc), never by importing it. A file with none of `default`, a method, `loader` or `socket` is not a route. The dev server holds an incremental `RouteIndex` and re-reads only the file that changed.
- FR2: `export const path = "/u/:handle"` overrides the file path. Conflicts stop startup and name both files. The route map keys follow the override.
- FR3: a `socket` export on any route file replaces `ws.ts`. `defineSocket` takes optional Standard Schemas and an `upgrade` hook that refuses with `error(401)`; `publish()` reaches a topic from any server code; the browser `socket(path)` is typed from the route map with reactive `status` and `last`, reconnect and backoff.
- FR4: only `index` adds no URL segment. `page.tsx` serves `/.../page`, `route.ts` serves `/.../route`, and `fast dev` prints one hint per leftover file (`legacyAliasHint`, `noteLegacyAliases`). Every app, template, doc and `PRODUCT.md` moved to `index.tsx`/`index.ts` or flat `pages/<dir>.tsx`, and websocket examples are `socket` exports.
- FR5: a `loader` export runs per request, is awaited, serialized and passed to the page as `data`.
- FR6: `fast dev` and `fast build` write `.fast/routes.d.ts`; `Ctx`, `LoaderArgs` and `socket` accept only mapped paths.
- FR7 (minimal): handlers, `loader` and a socket's `upgrade` receive `url`, `params`, `query`, `request` and `locals`. `error(status, message?)` builds an `HttpError`; thrown from a handler it answers `{ error }` JSON with that status, from a loader a status page (or JSON on a client navigation), from `upgrade` the message as text. PRD-70 extends both.

## Decisions

- Page props are `{ ...params, params, data }`; loader data crosses as JSON and the server renders the JSON form; a loader may return a `Response`.
- Client loader fetch is `X-Fast-Nav: 1` plus `X-Fast-Loader: 1`. The Outlet subscribes to `url.href`, but only a page with a loader remounts on a query-only change (its data depends on the query); any other page remounts on a path change and keeps its instance and state across `?q=`. Layouts persist.
- The loader JSON reply and the server-nav partial carry `Cache-Control: no-store` and `Vary: X-Fast-Nav, X-Fast-Loader`, since the page's HTML shares their URL.
- `PageProps<typeof loader>` types `data` as JSON delivers it (`Jsonify`): a `Date` is a `string`, functions and undefined properties are dropped, a top-level `undefined` is `null`.
- A `loader` cannot be combined with `renderMode` `"static"`, `"isr"` or `"ppr"`: cached HTML would not match per-request data. The scan refuses the file and names it; the loader needs `renderMode` absent or `"ssr"`.
- The build manifest is version 3: sockets are a capability on a route entry, not a separate list. A version 2 build is refused with a rebuild message.
- `url.params` uses `matchPath`, the matcher that fills the page's `params` prop, so both decode `%XX`, fill catch-alls as `string[]` and accept a trailing slash. `UrlStore.params` is `RouteParams`; `matchPattern` is gone.
- A `[...slug]` folder may hold only its `index` file: any other file under it would put a segment after the catch-all, so the scan refuses it naming the file.
- A socket upgrade goes through when the upgrade hook accepted it and the middleware chain answered 2xx, so a middleware that wraps `next()`'s response (to add a header) keeps sockets working. `fast dev` logs an upgrade request that was answered without upgrading.
- `locals` is an empty mergeable `Locals` interface filled by PRD-70.
- Route map keys are file-style ids or the override literal. Catch-alls are `string[]` named after the file (`*rest`), with at least one segment.
- The socket upgrade runs inside the middleware chain. Outgoing socket schemas must validate synchronously. Frames are JSON both ways.
- `convertSegment` lives in `router/segments.ts` so oxc never loads for middleware or rpc.
- Apps and templates use `index.tsx`/`index.ts` in the same directory so relative imports stay valid; docs show the flat `pages/<dir>.tsx` form.
- `apps/riffline/EDGE-CASES.md` is a historical log and keeps its old filenames.

## What running it found

- The suite stays green after the rename; `apps/blog/e2e/eager-route-queries.spec.ts` stays expected-fail (PRD-69).
- The website smoke (`/`, `/docs`, `/blog`, `/compare`, `/examples`, `/examples/counter`, `/examples/todo`, `/sse`, `/ws`) returns 200 on all and the dev server printed no `now serves` hint.
- `scanRouteHandlers` is exported from `@fast/core/elysia`, not `@fast/core/server`; the routing intro already said so and was left as is.
- The final review found `url.params` disagreeing with the `params` prop, a file under a catch-all folder matching every URL below it, query changes remounting every page, uncached-but-cacheable JSON replies, `Date` typed where a string arrives, and sockets refused behind a wrapping middleware. All fixed in one wave with tests.
- The re-review then found that wave's query fix stopped `navigation = "server"` and middleware-covered pages refetching on a query-only change. Fixed after review (A1): those pages key on the full href, with two unit tests and an e2e that fails on the old code.
- Merging `main` (Studio 2) brought fixtures named `page.tsx`, `route.ts` and `ws.ts`; they moved to `index` files and a `socket` export, and Studio's request tracing now wraps the PRD-74 handler and page paths.

## Follow-ups

- Dev vs start module state: dev imports the page module with `?update=` twice per request while handlers and sockets use the generation instance, so a page, `POST` and loader sharing module state works under `fast start` but not `fast dev`. Its own task, with a dev e2e.
- Dev edits re-run socket module state (riffline `live.ts` double-subscribes in dev).
- `url` outside page requests falls back to the last SSR request's value (pre-existing).
- `readRouteExports` misses `export type *`, `export default interface` and no-substitution template literals.
- The compiler's `__fastDevName` misreads a multi-line import with a trailing comma.
- Studio's Apply e2e (from `main`) once left `pages/apply-me/index.tsx` with `renderMode = "static"` after a green run: a late write after the spec's restore.
- Review comments moved to PRD-88 (`./$types`, typed topics, body parsed only if read, `[id]` in `path`) and PRD-89 (prerendered and query loaders).
