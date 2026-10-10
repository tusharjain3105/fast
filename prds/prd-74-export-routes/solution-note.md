# PRD-74 solution note

## What shipped

- FR1: `pages/` is read by parsing each file's exports (oxc), never by importing it. A file with none of `default`, a method, `loader` or `socket` is not a route. The dev server holds an incremental `RouteIndex` and re-reads only the file that changed.
- FR2: `export const path = "/u/:handle"` overrides the file path. Conflicts stop startup and name both files. The route map keys follow the override.
- FR3: a `socket` export on any route file replaces `ws.ts`. `defineSocket` takes optional Standard Schemas and an `upgrade` hook that refuses with `error(401)`; `publish()` reaches a topic from any server code; the browser `socket(path)` is typed from the route map with reactive `status` and `last`, reconnect and backoff.
- FR4: only `index` adds no URL segment. `page.tsx` serves `/.../page`, `route.ts` serves `/.../route`, and `fast dev` prints one hint per leftover file (`legacyAliasHint`, `noteLegacyAliases`). Every app, template, doc and `PRODUCT.md` moved to `index.tsx`/`index.ts` or flat `pages/<dir>.tsx`, and websocket examples are `socket` exports.
- FR5: a `loader` export runs per request, is awaited, serialized and passed to the page as `data`.
- FR6: `fast dev` and `fast build` write `.fast/routes.d.ts`; `Ctx`, `LoaderArgs` and `socket` accept only mapped paths.

## Decisions

- Page props are `{ ...params, params, data }`; loader data crosses as JSON and the server renders the JSON form; a loader may return a `Response`.
- Client loader fetch is `X-Fast-Nav: 1` plus `X-Fast-Loader: 1`. Pages remount on any path or query change, layouts persist; the Outlet subscribes to `url.href`.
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
