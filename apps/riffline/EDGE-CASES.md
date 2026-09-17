# Riffline edge-case ledger

Every edge case found while building Riffline against Fast, with the decision
taken and the test that pins it. Entries are append-only. When a new finding
contradicts an older one the older entry stays and gets a `Superseded by` line,
so a reversal is visible rather than silent.

Status values: `open` (found, not fixed), `fixed`, `decided` (behaviour chosen
deliberately, a test locks it), `wontfix`.

---

## Framework findings

### F1 - `live()` is missing from the `@fast/core` barrel
- **Status:** open
- `packages/core/src/client.ts` exports `live`; `packages/core/src/index.ts`
  does not, although it does export `channel`, which is equally browser-only.
  So `import { channel, live } from "@fast/core"` fails on `live` alone, for no
  reason a reader can infer.

### F2 - app tests are invisible to the repo test runner
- **Status:** open
- `bunfig.toml` sets `[test] root = "./packages"` and the root `test` script is
  `bun test packages/ --parallel`. Neither reaches `apps/`. Riffline's 254 unit
  tests run only when their path is passed explicitly, and never in CI.

### F3 - `tsc --noEmit` never type-checks app code
- **Status:** open
- Root `tsconfig.json` has `"include": ["./packages/*/src/**/*", "packages/*/tests/**/*"]`.
  `bun run check` reports a clean type-check while every app in `apps/` is
  unchecked. Each app carries its own `tsconfig.json` that nothing invokes.

### F4 - layout bindings never rebind after hydration
- **Status:** fixed
- **Reported as:** "Light mode button didn't work outside nav."
- **Symptom:** the theme toggle in the layout had no click handler after
  hydration. Its label never changed, `presence-count` never updated, and the
  console carried
  `hydration mismatch (text c2): server "2" != client "☾ Dark"`.
  `apps/blog/pages/_layout.tsx` carries a comment describing the same gap and
  works around it by mutating the DOM by hand.
- **Cause:** not the layout. Hydration ids are allocated in render order, and
  `query()` had no server-to-client transfer, so the client's first render
  always differed from the server's: the server rendered ten riffs, the browser
  started at `null` and rendered the empty branch. Every id after the divergence
  shifted, and because `_renderOutletSSR` renders the page first and the layout
  last, the layout absorbed the entire accumulated drift. Its handlers were
  looked up under ids that did not exist in the DOM.
- **Fix:** `query(getter, { key })`. The server's result is serialised into the
  page's hydration state as `q:<key>`; on the client `query()` reads
  `<script id="fast-state">` synchronously at construction (it sits earlier in
  the document than the bootstrap module) and adopts the value instead of
  fetching. The trees match, the ids line up, the layout binds.
- **Tests:** `packages/core/tests/reactivity/query-hydration.test.ts` (14),
  `apps/riffline/e2e/hydration.spec.ts` "layout reactivity".
- **Note:** the key is opt-in. A `query()` without one still diverges, so any
  page whose SSR output depends on data should pass a key.

### F5 - `key` on a component is dropped in SSR output
- **Status:** fixed
- **Symptom:** ten riffs rendered as ten DOM nodes with nine distinct ids: one
  row appeared twice after hydration.
- **Cause:** `h()` emitted `data-fast-key` in its attribute loop, which only the
  intrinsic-element path reaches. A component was called and its HTML returned
  before that loop ran, so `<RiffCard key={riff.id} />` produced markup with no
  key. The client had keys (`h()` records component keys in a WeakMap) while the
  server DOM had none, so `<For>` could not match a row to its server node and
  re-inserted it. Nothing warned.
- **Fix:** the SSR component path now injects `data-fast-key` into the root
  element of the component's output, unwrapping the compiler's `compute()`
  wrapper first. It declines when there is no single root, when the root is
  already keyed, or when the output is text.
- **Tests:** `packages/core/tests/ssr/component-key.test.ts` (12).

### F6 - `augmentWs` spread dropped every socket method
- **Status:** fixed
- **Symptom:** calling `ws.send()` in a `ws.ts` handler threw
  `ws.send is not a function`, and the throw took the whole dev server down.
- **Cause:** the helper built its return value with object spread. A Bun
  `ServerWebSocket` keeps `send`, `close`, `ping` and `subscribe` on its
  prototype, and spread copies own enumerable properties only, so handlers got
  the three helpers and nothing else.
- **Fix:** `packages/cli/src/ws-augment.ts` wraps the socket in a Proxy that
  binds methods to the socket and adds the helpers.
- **Tests:** `packages/cli/tests/ws-augment.test.ts` (13).

### F7 - a throwing websocket handler killed the dev server
- **Status:** fixed
- Bun's websocket callbacks are async, so an exception in a user's `open()`
  became an unhandled rejection and exited the process. A broken connection
  should drop; the server should not.
- **Fix:** `safeInvoke()` wraps every user handler invocation.

### F8 - `broadcast()` did the opposite of what it documented
- **Status:** fixed
- The helper called `server.publish()` while its comment said "Bun's publish
  excludes the sender by default". `server.publish` includes the sender;
  `ws.publish` excludes it. A chat client received its own messages back and
  rendered every line twice.
- **Fix:** `broadcast()` now excludes the sender, as documented, and
  `broadcastAll()` covers the relay case where the message did not originate
  from the socket carrying it.

### F9 - JSX props reach components wrapped in `compute()`, with no way to unwrap
- **Status:** open (worked around in the app)
- The compiler rewrites every non-literal JSX attribute to `compute(() => expr)`,
  so `<Feed initial={rows} />` hands the component a signal. `For` and `Show`
  unwrap this with `isReactive`/`readValue`, but both are private to
  `control-flow.ts` and are not exported from the package.
- **Why it matters:** the failure is silent. `props.rows.length` on a signal is
  `undefined`, `undefined > 0` is `false`, and the component renders its empty
  state with no error anywhere. The home feed shipped blank because of this.
- **Workaround:** `apps/riffline/pages/_ui/reactive.ts` re-implements the two
  helpers. The framework should export them.
- **Tests:** `apps/riffline/tests/reactive-props.test.tsx` (14).

### F10 - `route.ts` and `ws.ts` only work in `fast dev`
- **Status:** open
- `packages/cli/src/index.ts` gates route-handler dispatch behind `if (isDev)`
  and computes `wsRoutes = isDev ? scanWebSockets(pagesDir) : []`.
  `packages/cli/src/build.ts` mentions neither. In production every API route
  404s and every websocket route is unmounted.

### F11 - a module-level `query()` is shared across requests in production
- **Status:** open
- The dev server imports page modules with `?update=${Date.now()}`, giving each
  request a fresh module. Outside dev it imports the path directly, so the
  module is cached: a module-level `query()` runs once, resolves once, and every
  later request renders that first result. A personalised feed rendered this way
  would serve the first visitor's timeline to everyone.
- **Worked around in the app:** `lib/ssr-load.ts` renders the public feed on the
  server and fetches the personalised one after hydration.

### F12 - one bad route module silently disables every API route
- **Status:** open
- The dispatcher calls `scanRouteHandlers(pagesDir).catch(() => [])`. The scan
  imports every `route.ts`, so one module that throws at import time empties the
  whole handler list and every API route 404s with nothing logged. A missing
  export in an unrelated file cost an hour of looking at the wrong thing.

### F13 - the `bun:sqlite` browser stub was incomplete and disagreed with the real driver
- **Status:** fixed
- `db.run("PRAGMA foreign_keys = ON")` at module scope threw
  `db._db.run is not a function` in the browser: the stub had no `run` and no
  `transaction`. Its `get()` also returned `undefined` where bun:sqlite returns
  `null`, so code written against one environment broke in the other.
- **Fix:** the stub covers the surface app code calls, `transaction()` returns a
  callable, and `get()` returns `null`.
- **Tests:** `packages/core/tests/stubs/bun-sqlite.test.ts` (10), one of which
  asserts the real driver's return value alongside the stub's.

### F14 - `createDb` moved off the `@fast/core` barrel without updating callers
- **Status:** fixed
- Moving `column`/`createDb`/`table` to `@fast/core/server` (so the barrel could
  build for the browser) left `tests/e2e/fixture-app/db/index.ts` importing them
  from `@fast/core`. Fast Studio's Database panel had been failing ever since;
  the import is now corrected and `tests/e2e/studio.spec.ts` passes 6/6.

### F15 - bun:sqlite returns `null` for a missing row, not `undefined`
- **Status:** decided (documented in the app)
- `.get()` yields `null`, unlike better-sqlite3, whose types most
  SQLite-in-TypeScript code is written against. `apps/blog` types five query
  results as `| undefined`; those happen to work because they use truthiness,
  but `row === undefined` would silently never match.

### F16 - the dev server 404'd any import specifier containing a dot
- **Status:** fixed (PRD-38)
- The "serve other project files" branch was gated on
  `!pathname.includes(".") || endsWith(".ts") || endsWith(".tsx")`, which reads
  any dot as an extension. `./lib/db.server` and `./utils.helper` alike fell
  through to a 404.
- **Why it hurt so much:** the client bootstrap imports every route module, so
  one 404 in that graph takes the whole thing down and *nothing on any page*
  hydrates. The only clue in the console is `Failed to load resource`, with no
  indication that hydration was even attempted.
- **Fix:** ask the opposite question. A request is a module unless its extension
  names a real asset type. That branch is the last resort in the chain, so
  widening it cannot shadow an earlier handler.

### F17 - the SSR compiler hook served untransformed source on any error
- **Status:** fixed (PRD-38)
- The Bun `onLoad` that applies the Fast compiler during SSR ended in a bare
  `catch { return { contents: source } }`. Any failure in the transform path
  meant the page rendered without its `compute()` wraps: reactive text bindings
  dropped from 86 to 33 on one page, hydration ids diverged from the client,
  and the browser died with
  `Failed to execute 'insertBefore' on 'Node'` pointing nowhere near the cause.
- **Found by:** introducing exactly such a failure. A hoisted function referred
  to a variable that was no longer in scope; the `ReferenceError` disappeared
  into the catch, and the symptom took hours to trace back from the browser.
  `oxlint` flags the cause in under a second, which is the real lesson: run the
  gate before chasing browser symptoms.
- **Fix:** log the file and the error, and say plainly that hydration on that
  page will break. The fallback still happens, so the server stays up.

### F18 - the SSR compiler plugin was registered lazily, on first render
- **Status:** fixed (PRD-38)
- Registration lived inside the render branch. Bun caches a module the first
  time it is imported, so anything importing a `.tsx` before that point cached
  it untransformed and the render silently reused that copy. Nothing exercised
  the ordering until the route table began importing page modules to classify
  them by export.
- **Fix:** register once, before anything can import a `.tsx`. This also stops
  the plugin being re-registered on every request.

### F19 - `detectRenderMode` is exported but never called
- **Status:** open
- The CLI reads the explicit `renderMode` export instead, so the auto-detection
  in `ssr/auto-detect.ts` is dead code. It matters for PRD-38 because it
  analyses page *source*: once a handler shares the file, a `Fast.server` read
  inside `GET` would drag an otherwise-static page to `ssr`. Pinned in
  `packages/cli/tests/render-mode-stripping.test.ts` so that whenever it is
  wired up, it is wired to the stripped source.

### F20 - `fast build` was broken for every app in the repo
- **Status:** fixed
- **Found by:** asking whether the bundle split held in production, having only
  ever tested it against the dev server.
- Every app failed with `EISDIR reading file: .../packages/core/src/server`.
  The monorepo resolver accepted any candidate `existsSync` liked, and
  `existsSync` is true for a directory: `@fast/core/server` has both a
  `server.ts` and a `server/` directory beside it, and the directory won.
- **Fix:** `packages/cli/src/resolve-source.ts` resolves in bundler order (file,
  then extensions, then a directory's index) and never returns a directory.
- **Why it went unnoticed:** nothing in the repo ran `fast build`. Combined with
  F10 (route.ts and ws.ts are dev-only), Fast had no working production path at
  all, and no test that would have said so.

### F21 - the production client bundle contained the whole SQL layer
- **Status:** fixed
- Once `fast build` ran, the client bundle held every query in the app: the
  feed, reactions, riffs and auth SQL, plus the schema's table and column names.
  `bun:sqlite` is stubbed, so the queries were inert, but the schema is not
  something to publish.
- **Cause:** `lib/ssr-load.ts` has to run on both sides, so it is a client
  module, and it statically imported `domain/feed.ts`. The `.server` marker
  protects only what is put behind it, and an isomorphic module cannot itself
  be marked.
- **Fix:** the server half moved to `lib/feed-loader.server.ts`, reached through
  a dynamic import from the branch that only runs on the server.
- **The general lesson:** the marker is a discipline, not a guarantee. What
  makes it hold is the test below, not the convention.

### F22 - the bundle-safety test needed two different kinds of check
- **Status:** decided
- `apps/riffline/tests/bundle-safety.test.ts` runs a real `fast build` and scans
  the client output two ways, and a negative test proved both are needed:
  - a **derived invariant**: no `*.server.ts` module's distinctive string
    literals may appear in client output. "Distinctive" is computed by
    subtracting every literal that also appears in client-side app source, so
    `"application/json"` does not count and nobody maintains a list.
  - a **denylist**: no SQL, no schema table names, no session secret, no
    `bun:sqlite`, no `Bun.password`, regardless of which module they came from.
- Reintroducing F21's leak fails six assertions. Reintroducing it as a static
  import of a *marked* module fails none, because the stub still applies, which
  is why the denylist exists: the invariant covers marked modules, the denylist
  covers the mistake of not marking one.
- Two further checks assert the mechanism ran rather than the code merely being
  absent: the stand-in helper must appear, and the pages must still be there. A
  build that emitted nothing would otherwise pass everything.

### F23 - the build stubbed a much narrower set of node builtins than dev
- **Status:** fixed
- The dev server stubs every node builtin for the browser; `fast build` stubbed
  only `async_hooks`, `path`, `fs` and `bun:sqlite`. A driver reaching for `tls`
  or `perf_hooks`, which the postgres adapter does, failed the whole browser
  build. An app therefore ran in dev and could not be built at all.
- **Fix:** the build filter now matches the dev one. Two pipelines stubbing
  different sets is the general shape of this bug, and worth watching for.

### F24 - aura-home ships Drizzle and its SQL to the browser
- **Status:** closed by deletion, not by a fix
- Found the moment the bundle audit became part of `fast build`. The app's pages
  called Drizzle directly with no `typeof window` guard, so the ORM and every SQL
  fragment its query builder carries ended up in the client bundle.
- Fixing it meant routing the client path through `pages/products/route.ts` the
  way blog and riffline already do, which is app work rather than framework work.
- `apps/aura-home` was removed in the cleanup rather than repaired: a commerce
  demo that ships the database layer to the browser teaches the opposite of the
  boundary the framework is built on, and riffline already covers the same
  ground correctly. The `fast.bundleAudit.allow` exemption went with it.
- **What this entry is still worth:** the audit caught a real leak in a real app
  on its first run. That is the evidence for keeping it in `fast build`.

### F25 - the bundle audit needs a per-project opt-out, and a docs site proves it
- **Status:** decided
- The audit reads string content, so it cannot tell a code sample from a real
  query. `apps/website` documents `bun:sqlite` and SQL, and tripped on its own
  teaching material.
- **Decision:** opt-out is per denylist category, declared in the project's
  `package.json` under `fast.bundleAudit.allow`, and carries a `_why`. Putting
  it in the repo rather than in a CLI flag means an exemption is reviewable in a
  diff instead of living in someone's shell history.

### F26 - a built app served pages and nothing else
- **Status:** fixed (PRD-39)
- **Found by:** asking what `fast start` actually serves, having only ever
  tested `fast dev`.
- Measured on a built Riffline: every API route 404, websocket upgrade 404, and
  two cases returning **200 with an HTML body** where JSON or a 405 was due. A
  client checking `res.ok` believed those had succeeded, which is worse than
  the 404s.
- **Three causes, all the same shape.** Dispatch was behind `if (isDev)` and
  called a filesystem scan a built server cannot do. `wsRoutes` was
  `isDev ? scan : []`. And the manifest was built from `scanPages`, which
  matches `.tsx`, so every handler-only module under `pages/api` was invisible.
- **Fix:** one route table, filled by a scan in dev and by the manifest in
  production. The `isDev` gate moved off the dispatch and onto how the table is
  sourced, so a feature cannot land in one environment alone.

### F27 - the route manifest embedded absolute build-machine paths
- **Status:** fixed (PRD-39)
- Entries read `/Users/justmac/projects/.../pages/page.tsx`. A build produced in
  CI and run in a container resolves none of them. Unnoticed for the same reason
  as F26: nothing ran a built app.

### F28 - the argon2 suite outgrew bun's default test timeout
- **Status:** fixed
- `packages/auth` hashes with argon2, which is deliberately expensive. Under
  ten-way parallelism it regularly passed the 5s default and failed as a
  timeout rather than an assertion. It became CI-blocking the moment app tests
  joined the run and raised the load.
- **Decision:** raise the timeout in the `test` script rather than retry until
  green. The default was never a considered value for this workload.
- **Recurred in the e2e suites.** Signing in hashes too, so the moderator
  sign-in test took 5.4s against Playwright's 5s assertion default: marginal on
  an idle machine and reliably lost under the full suite, where it failed once
  and went flaky once. Both Riffline configs now allow 15s. The suite also
  dropped from 3.1 minutes to 1.3 because nothing needs retrying.
- **The general shape:** a default timeout is a guess about a workload nobody
  measured. Where the work is deliberately expensive, say so.

### F29 - fifteen tests skipped and nobody could tell what was lost
- **Status:** fixed
- The cache adapter contract runs the same behaviours against the memory and
  redis backends. Without a server the redis half skipped, so `bun test`
  reported 15 skips with no indication of what had gone unchecked.
- **The question worth asking:** could a fake take its place? Half of it, and
  the half that mattered. A fake cannot tell you how Redis behaves, so writing
  one to stand in for the contract would only confirm the adapter agrees with
  the fake. It can tell you exactly what commands the adapter sends, and that
  is where every real bug in this adapter has been: Bun's `mget` takes varargs
  where ioredis takes an array and throws otherwise, `EX` needs whole seconds
  so a sub-second ttl must round up rather than floor to zero, and `expire`
  answers 1 or 0 rather than a boolean. All three were found by probing a live
  server, and none had a test.
- **Fix:** `redis-adapter.test.ts` asserts command shape against a recording
  double: 22 tests, no server, 11ms. Reintroducing all three bugs fails four of
  them. The contract suite still skips without a server, and now says what is
  skipped and prints the docker command to run it.
- **Testability gap it exposed:** `RedisAdapterOptions.client` covered the
  command connection only. Subscribing always opened its own link, so the whole
  pub/sub path was unreachable without a live server. Options take a
  `createClient` factory now, and both connections go through it.

---

## Product decisions

### D1 - one reaction per person per riff, kind stored as data
- **Status:** decided
- `reactions` carries a `kind` column against a `reaction_kinds` registry, so
  adding "meh" or "fire" is an insert, not a migration and not a deploy.
  `UNIQUE(riff_id, user_id)` means reacting again replaces the previous kind.
- **Consequence:** a person cannot both like and "meh" the same riff. If the
  product later wants stackable reactions, that unique index is the thing to
  revisit, and the tests naming it will fail loudly.

### D2 - switching reaction kind preserves the original timestamp
- **Status:** decided
- Ranking reads reaction recency, so refreshing `created_at` on every switch
  would let anyone re-float an old riff by toggling a reaction on and off.

### D3 - a banned account keeps read access and loses every write
- **Status:** decided
- A ban is a timestamp on the account, not a role change, so permissions return
  intact on unban. A banned account can still sign in: blocking that would also
  hide the notice explaining what happened.

### D4 - an ownership-scoped permission called with no resource is denied
- **Status:** decided
- `can(actor, "riff:edit")` with no target returns false. Failing closed keeps a
  forgotten argument from reading as a blanket yes.

### D5 - the last admin cannot be demoted
- **Status:** decided
- Enforced in `domain/rbac.ts` rather than in the route, so every caller
  inherits it. There is no in-app recovery from zero admins.

### D6 - cache invalidation is version-tagged, never scanned
- **Status:** decided
- Redis has no cheap "delete `feed:*`": `KEYS` blocks the server and `SCAN`
  races writers. Tagged keys embed a version counter, so `bump("feed")` is O(1)
  and stale entries expire on their own.

### D7 - a cached `null` is a hit; only a missing key is a miss
- **Status:** decided
- Values are stored in a one-element envelope, so "this profile does not exist"
  is cacheable. Without it every lookup of a missing row re-runs the query.

### D8 - self-reactions are stored but excluded from ranking
- **Status:** decided
- The button has to reflect your own choice, so the row is stored and shows in
  the displayed count. Counting it in the ranking would hand every author a free
  like on everything they post.

### D9 - deletion is idempotent for the author, editing is not
- **Status:** decided (**revised** after the API probe)
- **Original:** `can()` denied any ownership-scoped action on a soft-deleted
  riff, so an author re-deleting their own riff got a 403. That case was never
  specified; it fell through to deny.
- **Now:** `riff:delete` succeeds for the author regardless of `deleted_at`. A
  double-tap, a retried request or a stale tab must not answer 403 for work that
  is already done, and re-deleting changes nothing. `riff:edit` stays denied:
  rewriting a removed riff would resurrect content moderation took down.
- This does not contradict the earlier moderator rule ("still lets a moderator
  delete an already-deleted riff"); it extends the same reasoning to authors.

### D10 - hashtags render in the order they appear in the riff
- **Status:** decided
- **Found by:** the API probe, which expected `["probing", "rust"]` and got
  `["rust", "probing"]`.
- Reads ordered by the `hashtags` table's id, which is the order tags were first
  coined anywhere on the site, so a riff mentioning a brand-new tag first listed
  it last. Migration `0002` adds `riff_hashtags.position`.

### D11 - only membership changes retire the cached feed
- **Status:** decided
- `riff:new` and `riff:deleted` bump the feed tag; `riff:reaction` does not.
  Bumping on every reaction would rebuild the ranking on each tap and make the
  cache decorative under load. The 15-second TTL picks score changes up.

### D12 - the feed carries top-level riffs only
- **Status:** decided
- Replies belong to their thread. A quote is a top-level riff: it is the
  quoter's own writing.

### D13 - a quote of a deleted riff renders as a tombstone
- **Status:** decided
- Dropping the quote when the original goes away would delete the quoter's
  commentary along with someone else's riff.

### D14 - the ranked pool is bounded by recency
- **Status:** decided
- 500 most recent riffs. Ranking the whole table would get slower every day for
  no benefit: the decay curve puts anything outside that window at effectively
  zero.

### D15 - only the ranked order is cached, not the rendered rows
- **Status:** decided
- Scoring the pool is the expensive part; hydration is a handful of indexed
  lookups. Splitting them keeps reaction counts and your own reaction live while
  the page stops reshuffling under a reader between requests.

### D16 - new riffs are offered, not spliced in
- **Status:** decided
- SSE reports new riffs and the page shows a count. Reordering under someone
  mid-read is the most irritating thing a live feed can do.

### D17 - the first account created is an admin
- **Status:** decided
- Role assignment requires an admin, so without this there is no way to get one.

### D18 - sign-in cannot be used to enumerate accounts
- **Status:** decided
- A wrong password and an unknown handle return the same message, and the
  unknown-handle path verifies against a dummy argon2id hash so the two take
  comparable time.

### D19 - handles are lowercase, `[a-z0-9_]`, compared case-insensitively
- **Status:** decided
- Handles appear in URLs (`/u/alice`). Anything needing escaping there becomes a
  routing bug, and allowing "Alice" alongside "alice" is an impersonation
  vector. The unique indexes are on `lower(handle)` and `lower(email)`.

### D20 - hashtag extraction rejects more than it accepts
- **Status:** decided
- A `#` counts only at the start of the text or after whitespace or an opening
  bracket, and a tag needs at least one letter. This rejects `docs#routing`,
  `##heading`, `issue#42`, `#1` and `#2026`. False positives are the expensive
  mistake: a URL fragment silently minting a topic that then appears in
  follow suggestions and trending.

### D21 - a riff's length is counted in code points
- **Status:** decided
- `"🎸".length` is 2 in JavaScript, so a UTF-16 count would cut a riff of emoji
  off at half the visible characters. The composer's counter uses the same rule
  as the server, so the number on screen matches what will be accepted.

### D22 - server-side feed rendering is anonymous
- **Status:** decided (forced by F11)
- Pages render the public feed on the server and fetch the personalised one
  after hydration. A module-level `query()` is shared across requests outside
  dev, so rendering a personalised feed there would leak one reader's timeline
  to the next.

### D23 - the e2e database is emptied, not deleted
- **Status:** decided
- Playwright reuses a running dev server locally, and unlinking a database it
  has open leaves it writing to a deleted inode. Every later request then fails
  with "disk I/O error", which reads like a product bug and is not one.

### D24 - the socket relays riff events because a route handler cannot
- **Status:** decided (works around F10's neighbour)
- Nothing exposes `server.publish` to a `route.ts` handler; broadcasting is
  reachable only through a connected socket. `pages/live/ws.ts` keeps the
  sockets it has and fans out through one of them with `broadcastAll`.
