# PRD-88 solution note

## What shipped

- FR1: `export const path` takes `[id]` and `[...rest]`, the same syntax as file names. `:id`, `*rest` and a bare `*` stop startup with the bracket form to write instead. The route map key is the bracket form. Breaking; in the CHANGELOG.
- FR2: `fast dev`, `fast build` and the new `fast types` write `.fast/types/`, laid over `routes/` through tsconfig `rootDirs`. A route imports `Params`, `Ctx`, `LoaderArgs`, `PageProps<typeof loader>` and `Route` from `./$types`, with params from the file path or the `path` override; stale files are pruned. create-fast runs `bun run types` after install, so a fresh app type-checks before any dev or build run; every template and README has the step. `Ctx<"/path">` stays for shared helpers.
- FR3: the route scan records literal topics in `join`, `broadcast` and `broadcastAll`; `.fast/routes.d.ts` has a `TopicMap`, so `publish()` checks a literal topic and its message type, and a run-time name takes anything. At run time `ws.join` registers the socket's send schema, so `publish()` validates as `ws.broadcast` does. `typed<T>()` declares a message type with no schema.
- FR4: the scan marks POST, PUT, PATCH, DELETE and OPTIONS handlers that provably never read `body`; they get the request unread. Anything the scan cannot decide is parsed first. Parsing follows Content-Type: JSON, urlencoded and multipart as an object (repeated names as arrays, files as `File`, `_csrf` dropped, prototype keys refused), `text/*` as a string, each through the body guard. `query` is built on first read. Body limits and CSRF wrap every route before dispatch, unchanged.

## Decided

PM, not asked (implementer proposals accepted on review, 2026-11-07):
- `./$types` is one module per folder (TypeScript resolves one specifier per folder); each route also has `./<stem>.$types`, and a folder whose files take different params gets a `./$types` whose error names the per-file modules.
- `typed<T>()`, not `type<T>()`, to avoid parser ambiguity.
- Topic schemas register when a socket joins; unoccupied topics are pruned past 1024, amortized. A `publish()` to a topic nobody joined is sent unvalidated (documented).
- Handlers the scan cannot decide parse by Content-Type too, so `ctx.body` behaves the same everywhere.

## What running it found

- Review: a fresh scaffold failed `tsc` until `fast dev` had run; fixed with `fast types`. Multipart bodies were held as bytes, text and a parsed form at once; now parsed once from bytes. Topic pruning scanned the registry on every new topic past 1024; now amortized.
- Review probed 15 ways of reading `ctx.body` the scan might miss (`Reflect.get`, computed keys, aliasing, spread, `eval`, `with`); the scan treats each as a read, and the failure direction is `undefined`, never raw data.
- Behaviour changes for existing apps: `ctx.body` for form and text bodies was `undefined` and is now an object or string; a handler that never reads `body` no longer gets the JSON guard's 400 for a hostile body (limits and CSRF still apply).
- Pre-existing, not fixed: `fast dev` never answers a chunked body over the cap while the client is still sending (`fast start` answers 413). Suspected cause: dev request tracing clones the request. Needs its own task.
