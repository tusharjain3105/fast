# Changelog

Releases before 0.2.2 were first tagged 1.0.0 to 1.1.1 and renumbered while Fast is unreleased.

Each release lists what changed for someone building on Fast, grouped by kind, with the PRD that
specified it where there is one (`prds/prd-NN-*/`). The raw commit subjects sit under each release
in a collapsed Commits list. `bun run release` turns the Unreleased section into the next release.

## Unreleased

Since v0.2.2, built on the `feat/export-routes` branch: 114 commits plus 21 merges, 2026-10-10 to
2026-10-11.

### Breaking changes

- **Routes are read from their exports, and `page` and `route` are ordinary names (PRD-74).** The
  route table is built by parsing each file's exports, never by importing it. A file is a route only
  when it exports one of `default`, a method (`GET`, `POST`, ...), `loader` or `socket`.
  Only `index` adds no URL segment: `blog/page.tsx` now serves `/blog/page` and `api/route.ts`
  serves `/api/route`. `fast dev` prints one hint per leftover file naming the URL it now serves.
  - How to upgrade: rename `x/page.tsx` to `x/index.tsx` (or `x.tsx`) and `x/route.ts` to
    `x/index.ts`, then follow any hint `fast dev` still prints.
- **A `navigation` export must be a literal (PRD-74).** Route files are no longer imported to build
  the table, so `navigation` is read from source, through `as const`, `satisfies` and parentheses.
  Anything else (a variable, a call) stops the scan naming the file, rather than falling back to
  client navigation.
  - How to upgrade: write `export const navigation = "server"` as a string literal.
- **`ws.ts` is replaced by the `socket` export (PRD-74).** The `ws.ts` scanner is gone. A WebSocket
  is now `export const socket = defineSocket({ upgrade, open, message, close })` on any route file,
  beside its page and methods. Frames are JSON both ways: `ws.send`, `ws.broadcast` and
  `ws.broadcastAll` take values. Optional Standard Schemas (`receive`, `send`) validate frames, and
  `upgrade(ctx)` can refuse with `throw error(401)` and returns `ws.data`. The upgrade runs inside
  the `_middleware.ts` chain for its URL.
  - The callbacks' signatures change: a `ws.ts` handler took a context object, `open({ ws })` and
    `message({ ws, data })` with `data` a string; a socket callback takes the socket first,
    `open(ws)` and `message(ws, message)` with `message` already parsed.
  - A leftover `ws.ts` that exports only `open`, `message` or `close` is silently not a route:
    nothing serves it. `fast dev` prints a one-time hint for it naming the socket export.
  - How to upgrade: move each `ws.ts` file's callbacks into a `defineSocket({...})` call exported
    as `socket` from the route file for the same URL (`routes/chat/ws.ts` becomes the `socket`
    export of `routes/chat/index.ts`), change their signatures, and drop the `JSON.parse` and
    `JSON.stringify` around messages:

    ```ts
    // before: routes/chat/ws.ts
    export const message = ({ ws, data }) => {
      const event = JSON.parse(data ?? "");
      ws.broadcast("chat-room", JSON.stringify(event));
    };

    // after: routes/chat/index.ts
    export const socket = defineSocket({
      message(ws, message) {
        ws.broadcast("chat-room", message);
      },
    });
    ```
- **`loader` is a reserved route export, and page props carry `data` (PRD-74).** A `loader` export
  makes a file a route and runs per request. It needs a default export beside it, and cannot be
  combined with `renderMode` `"static"`, `"isr"` or `"ppr"`: the scan refuses the file and names it.
  Page props are now `{ ...params, params, data }`.
  - How to upgrade: rename any unrelated export called `loader`, and drop the cached `renderMode`
    from a page that gains a loader.
- **Built apps need a rebuild (PRD-74).** The build manifest is version 3: sockets are a capability
  on a route entry rather than a separate list. `fast start` refuses a version 2 build with a
  rebuild message.
  - How to upgrade: run `fast build` again.
- **Router exports moved (PRD-74).** `matchPattern` is gone (use `matchPath`, the matcher that also
  fills the page's `params`), `scanPages` is no longer exported, and `scanRouteHandlers` moved from
  `@fast/core` and `@fast/core/server` to `@fast/core/elysia`, so the browser graph of
  `@fast/core/server` no longer reaches the oxc-based scanner. `url.params` is typed `RouteParams`
  and now decodes `%XX`, fills catch-alls as `string[]` and accepts a trailing slash, exactly as the
  `params` prop does.
  - How to upgrade: import `matchPath` from `@fast/core` and `scanRouteHandlers` from
    `@fast/core/elysia`.
- **A file inside a `[...slug]` folder other than `index` is an error (PRD-74).** It used to match
  every URL below the catch-all; the scan now refuses it, naming the file.
  - How to upgrade: move such a file out of the catch-all folder, or into its `index` file.
- **`routes/` replaces `pages/` (PRD-97).** `fast dev`, `fast build` and `fast start` read
  `routes/`. An app with `pages/` and no `routes/` stops before serving or building with one line
  naming both fixes. `fast.config.ts` gains `routesDir` (project-relative), which moves the
  directory for every command, dev module URLs (`/<routesDir>/...`), the built client output
  (`.fast/dist/client/<routesDir>/`), HMR, Studio's Apply and test writer, and the route map. With
  both folders present, `routes/` is read and `fast dev` prints that `pages/` is ignored. A
  `_`-prefixed file or folder is never a route, and `/__` paths are reserved for Fast's dev tools.
  - How to upgrade: run `git mv pages routes`, or set `routesDir: "pages"` in `fast.config.ts`.
- **Delegated events bubble to outer handlers (PRD-96).** With nested handlers for the same event
  (an `onClick` inside an `onClick`), only the innermost used to run. Every matching handler now
  runs, innermost first, until one calls `stopPropagation()`, `stopImmediatePropagation()` or sets
  `cancelBubble`. A throwing handler is reported with `reportError` and the outer handlers still
  run.
  - How to upgrade: call `event.stopPropagation()` in an inner handler that must not trigger the
    one around it.
- **`For` rows carry boundary markers in server HTML (PRD-84).** The server writes
  `<!--r:E.S.C-->` before each `For` row and one after the last, plus `:key` for keyed rows (URI
  encoded, `-` as `%2D`), about 14 bytes per row plus the key. Hydration adopts or removes whole rows
  by these markers. `ErrorBoundary` likewise writes `<!--eb:cfN-->...<!--/eb:cfN:E.S.C-->` (PRD-95).
  Markup without row boundaries, such as HTML cached before this change, still hydrates: its rows
  are rebuilt after hydration with ids matching.
  - How to upgrade: rebuild so pre-rendered and ISR pages carry the markers, and update any test
    that compares server HTML exactly.
- **`export const path` uses the file-name syntax (PRD-88).** A path override names params as file
  and folder names do: `"/u/[id]"`, `"/docs/[...rest]"`. `:id`, `*rest` and a bare `*` stop
  startup naming the file and the bracket form to write. The route map key is the override as
  written, so `Ctx<"/u/[id]">` replaces `Ctx<"/u/:id">`.
  - How to upgrade: rewrite each override in brackets, as the startup error shows.
- **`ctx.body` follows Content-Type, and only for a handler that reads it (PRD-88).** A plain
  handler's `body` was parsed only for JSON. It is now also a urlencoded or multipart form as an
  object (repeated names as arrays, files as `File`, no `_csrf` field) and a `text/*` body as a
  string; a form with a prototype key or over the JSON limits is a 400. A handler the route scan
  proves never reads `body` (`POST({ request })`) gets the request unread, so it can stream it;
  one it cannot read (the context passed on, a `route()` call) is parsed first. `query` is built
  on first read.
  - How to upgrade: a plain handler that relied on `body` being `undefined` for a form or text
    post reads `body` as the parsed value now; one that reads the request itself is unchanged.

### Added

- **`fast studio` runs Studio as its own process, with a Fast MCP server (PRD-154).** It binds
  127.0.0.1 (default port 4700), prints `http://127.0.0.1:<port>/?token=...`, refuses every request
  without that per-run token or with a foreign Host or Origin, and supervises the app's `fast dev`:
  restarted with backoff after a crash, started once a `routes/` folder exists. `/mcp` (Streamable
  HTTP) and `fast studio mcp [dir]` (stdio) give Claude Code read tools (`list_routes`,
  `read_schema`, `read_config`, `last_error`, `recent_requests`, `trace`, `project_status`) and
  build tools (`create_entity`, `add_route`, `add_auth`, `add_socket`, `add_flow`, `add_seo`,
  `add_deploy`) that write plain Fast code, never overwrite without `overwrite: true`, and record
  what they wrote in `.fast/studio/provenance.json`. Studio at `/__studio` inside `fast dev` is
  unchanged.
  - How to upgrade: `fast studio` used to print and open `http://localhost:3000/__studio`. That URL
    still works under `fast dev`; `fast studio` now starts the supervisor and opens a browser only
    with `--open`.
- **Route types without the path: `./$types` and `fast types` (PRD-88).** `fast dev`, `fast build`
  and the new `fast types` write `.fast/types/`, laid over the routes by tsconfig
  `rootDirs: [".", ".fast/types"]`, so a route imports `Ctx`, `LoaderArgs`, `PageProps`, `Params`
  and `Route` from `./$types`. A folder whose route files take different params names each
  file's `./<stem>.$types` instead. `fast types` writes the types and exits, for a fresh checkout
  or CI before `tsc`; create-fast runs it after install and adds `bun run types`.
- **Typed `publish()` and `typed<T>()` (PRD-88).** Topics a socket joins or broadcasts to by a
  literal are listed in `.fast/routes.d.ts` with that socket's `send` type: `publish("chat", msg)`
  checks the topic and the message, a name built at run time takes anything. At run time
  `publish()` passes the joined sockets' `send` schema, as `ws.broadcast` does. `typed<T>()`
  declares a socket's message type with no schema, keeping `ws.data` inferred from `upgrade`.

- **Loaders (PRD-74).** `export async function loader(args)` runs on the server for every request,
  is awaited, and its value reaches the page as `data`, serialized for hydration and fetched with
  `X-Fast-Nav: 1` and `X-Fast-Loader: 1` on a client navigation. It may return a `Response` (a
  redirect). `PageProps<typeof loader>` types `data` as JSON delivers it: a `Date` is a `string`,
  functions and undefined properties are dropped. Only a page with a loader remounts on a
  query-only change; other pages keep their state across `?q=`. Loader replies and server-nav
  partials send `Cache-Control: no-store` and `Vary: X-Fast-Nav, X-Fast-Loader`.
- **`error(status, message?)` and `HttpError` (PRD-74).** Thrown from a method handler it answers
  `{ error }` JSON with that status; from a loader, a plain status page on a full load or JSON on a
  client navigation, after which the router loads the URL in full; from a socket's `upgrade`, the
  message as text.
- **Path override and a typed route map (PRD-74).** `export const path = "/u/[handle]"` serves a file
  at another URL; two files claiming one URL stop startup naming both. `fast dev` and `fast build`
  write `.fast/routes.d.ts`, so `Ctx<"/users/[id]">`, `LoaderArgs<...>` and the browser `socket()`
  accept only mapped paths and type `params` from them.
- **Request context on every handler (PRD-74).** Method handlers, `loader` and a socket's `upgrade`
  receive `url`, `params`, `query`, `request` and `locals` (empty for now; PRD-70 fills it).
- **`publish(topic, data)` and a typed browser `socket(path)` (PRD-74).** `publish()` reaches a
  topic from any server code. `socket()` has reactive `status` and `last`, reconnects with backoff,
  and is typed from the route map.
- **Studio 2 (PRD-81).** `/__studio` is rebuilt: light by default, dark from the OS or a remembered
  toggle, views in the URL hash.
  - Requests: every dev request is a trace of timed spans (middleware, handlers, rpc functions, page
    load, compile, queries, SSR render and SQL from `createDb()`, never parameter values), shown as a
    waterfall with filters, replay and copy as curl. Each traced response carries `X-Fast-Trace`.
    Tracing is off in a built app, which sends no trace header and has no trace API.
  - Speed: per page render mode and why, p50 and p75 server time, HTML size, and a faster render
    mode with the line to add, only when the page and its layout provably need no per-request
    render.
  - Playground: call any route or `rpc()` function through the real endpoint and codec, with Body,
    Headers and Trace tabs and a history.
- **Studio power tools (PRD-82).** Call as a cookie profile (This tab, Anonymous, or your own);
  dry run a call inside a rolled-back transaction while other requests wait, with its writes listed
  under Side effects; typed forms built from each `rpc()` function's parameters; save a call as a
  test in `tests/<module>.test.ts`; and Apply, which writes Speed's suggested `renderMode` line into
  the page and re-measures.
- **`@fast/core/testing` (PRD-82).** `createRpcTester({ root })` calls server functions through the
  real endpoint with middleware, optional cookies and `rollback: db`. It takes `routesDir` (default
  `"routes"`, PRD-97).
- **Full request and response details in Studio (PRD-83).** Requests shows every header, cookie and
  body sent and received, and an rpc call opens on its decoded arguments and returned value. Bodies
  are captured from copies, capped at 256 KB and 2 s, for the last 200 requests, in dev only. Traces
  still hold no values.
- **Event handlers know their element (PRD-96).** Every handler, delegated, direct and the nine
  synthetic events, runs with `this` as its element and gets the element as its last argument:
  `(event, el)`, `(value, el)`, `(entry, el)`. JSX types declare both per tag.

### Fixed

- **Hash links scroll to their target (PRD-93).** Same-page `#id` links are left to the browser and
  `url.hash` follows `hashchange` without remounting. A link to another page with a hash scrolls
  once that page is in the DOM, for client, server-nav and loader routes, waiting up to 5 s for a
  late target. Wheel, touch, key or pointer input cancels a pending scroll, and a double click while
  a page loads no longer lets the browser jump the old page.
- **`onMount` fires after hydration (PRD-87).** It used to run only for client-rendered content, so
  anything set up in `onMount` was missing on a server-rendered first load. It now fires after
  bindings attach, innermost first, after a server-nav partial is in the document, and when a failed
  server navigation falls back to a client render. A throwing handler is logged and the rest still
  run.
- **A compute shown in two places updates in both (PRD-86).** A subscriber that read a compute
  during a flush could swallow the update for every other subscriber. Each subscriber now records
  the last value it got and is notified when the value differs. Subscribing the same callback twice
  still registers it once.
- **Server rendering evaluates each reactive child once (PRD-84).** A stale compute's `peek()` now
  evaluates and caches, so event ids are contiguous from `e0` and match hydration. Before, handlers
  could bind to the wrong elements; the website's search modal never opened.
- **`For` hydrates whole server rows (PRD-84).** Fragment, `Show`-root and nested `For` rows are
  adopted whole, server rows with no client item are removed (the "list rendered twice" bug), a row
  whose key differs is rebuilt, and lookups stay inside the root being hydrated, so a nav partial
  never adopts a layout's list. Client-rendered fragment, `Show` and nested `For` rows, which threw
  before, now work. A key with a lone UTF-16 surrogate no longer fails the whole render.
- **`ErrorBoundary` in JSX catches its children's errors (PRD-95).** The compiler now wraps its
  children, and an element or fragment `fallback`, in a thunk, so a child that throws during client
  render, hydration or SSR is caught. Identifier, call and function fallbacks and a single function
  child are left as written. Hydration follows the server's result; a throw only on the client swaps
  to the fallback after hydration with a dev warning.
- **Type-only imports never reach the browser in dev (PRD-99).** `import { Ctx } from "@fast/core"`
  failed in the browser because the dev transpile kept unused imports. They are now dropped, unless
  the app's tsconfig sets `verbatimModuleSyntax`. `fast build` already dropped them.
- **`url` on the server is per request (PRD-74).** It reads a per-request scope instead of a value
  frozen at the first render, fixing `url.params` showing the first visitor's article (PRD-69). The
  hydration state script escapes `<`.
- **Loader and server-nav races (PRD-74).** A stale loader or server-nav fetch that fails or
  redirects no longer hard-navigates over a newer navigation, and a loader route whose partial is
  refused loads in full instead of rendering without data. Server-nav and middleware-covered pages
  refetch on a query-only change.
- **Sockets (PRD-74).** A throwing `open` or `message`, or a socket module that fails to load,
  closes the connection with 1011 after logging, instead of leaving the client on a dead socket. A
  middleware that wraps `next()`'s response no longer breaks the upgrade.
- **Named catch-alls through the Elysia adapter (PRD-74).** `/posts/*slug` returned 404; it now
  arrives as `params.slug: string[]`, decoded as Fast's own server decodes it.
- **`onDebouncedClick` fires after hydration (PRD-96).** It had no hydration case and never ran on a
  server-rendered page.
- **`h()` creates SVG elements in the SVG namespace.** An inline `<svg>` built in the browser was an
  unknown HTML element and drew nothing.
- **`fast dev`, `fast build` and `fast start` work from outside the app.** Run from another
  directory, a build compiled pages with React's JSX runtime and failed with "Cannot find package
  'react'". The commands now re-run themselves in the app's directory.
- **Built apps serve their client code from any build directory.** `fast build <path>` from above
  the app nested the client output, so nothing hydrated. A `page.tsx` beside a `route.ts` at one
  path also no longer answers 500 in production.
- **create-fast initialises git in the new app.** Run from a git hook, it re-initialised the hook's
  repository instead, because it inherited `GIT_DIR` and friends.
- **Blog template.** Liking an article now updates the home list, and the session secret error says
  to put it in `.env`. `fast start` prints the app's own error rather than burying it in the
  manifest path.
- **Studio Speed** follows a page's local imports before suggesting a faster mode, so a page that
  loads data through a helper is no longer offered `static` or `isr`.

### Changed

- **Route handlers load on first request (PRD-74).** The CLI imports a handler only when a request
  reaches it, and the dev server re-reads only the route file that changed. Code at the top of a
  route file no longer runs at startup.
- **Studio 1's Routes, Logs and Playground views are gone (PRD-81).** Requests, Speed and the new
  Playground replace them; Signals and Database are restyled.
- **An unkeyed `For` matches rows by index.** This is now documented: without a key, a row keeps
  the content it first rendered when its item changes in place. No `For` re-renders a row whose
  item changed under the same key. Pass a key when items can change.

### Performance

- **`For` updates (PRD-84).** Creating, reversing and replacing 10k rows is 2.5 to 8x faster since
  `For` tracks whole rows; clearing is 1.27x slower.
- **Compute flush (PRD-86).** The fix for shared computes costs 1.05x to 1.12x per write against the
  previous code, and 0.93x for a chain with a subscriber on every node.
- **Benchmark baseline (PRD-79).** `bun run bench` now measures Fast against itself and against
  Solid, Svelte, React and Vue (client) and Elysia, Hono and Express (server). The first baseline,
  and what it found (Fast behind Elysia on server throughput, `For` and hydration costs that PRDs
  90, 91 and 94 address), is in
  [prds/prd-79-benchmarks/solution-note.md](prds/prd-79-benchmarks/solution-note.md).

### Docs

- Export-based routing, loaders, `error()`, `ctx.url`, catch-all params and sockets are documented
  under `docs/routing` and `docs/realtime`; every doc, template and `PRODUCT.md` uses `index` files,
  `socket` exports and `routes/` (PRD-74, PRD-97).
- `docs/reactivity/state.mdx` explains that where a state is created decides whether it survives
  navigation, and the create-fast home pages say so in a comment.
- Event docs show `this`, `(event, el)` and bubbling (PRD-96); Studio docs describe the new views.
- Website: the search modal opens with the button, Ctrl+K or Cmd+K and closes with Escape, the
  backdrop or a result (PRD-40); the docs sidebar follows the hash and scrolling, is readable in
  light mode, and collapses to an "On this page" menu on phones (PRD-42).
- Planning: new or rewritten PRDs 54, 68 to 70, 75, 76, 79, 80, 84 to 100 and the website PRDs 40
  to 44; Studio 2's PRDs renumbered 63 to 65 into 81 to 83; one launch roadmap with a Now and next
  section; the pre-launch runbook updated for v0.2.2.

### Tooling and internal

- `bun run bench [suite]` with `self`, `client` and `server` suites, per-scenario baselines, a
  regression rule (beyond the spread and 20%) and a load guard (PRD-79).
- `tests/e2e-prod` builds and starts the fixture app and covers pages, hydration, API routes, 405,
  server functions, websockets and the manifest; `bundle-safety.test.ts` scans its client bundle.
- `apps/blog`, `apps/playground` and `apps/riffline` are removed; only `apps/website` and
  `apps/starters` remain, and what they tested moved to the e2e fixture. Before the removal,
  `apps/blog` got the drafts privacy fix the blog template already had (PRD-69).
- Lint, format and `tsc` check only tracked files.
- The `pm` skill replaces `/pickup`, and runs a fresh reviewer against the PRD after each task.

## v0.2.2 (2026-10-10)

### Breaking changes

- **`fast start` runs in production by default.** It sets `NODE_ENV=production` unless already set,
  so secure cookies and production secret checks apply to a plain `bun run start`. A manifest that
  fails to import now exits 1 instead of serving 500s.
  - How to upgrade: set real production secrets (the blog template needs a `SESSION_SECRET` of at
    least 32 characters), or set `NODE_ENV` yourself to keep the old behaviour.

### Added

- **Starters in create-fast (PRD-62).** `create-fast` asks how to start (a tutorial, a template or a
  blank app), with `--tutorial` and `--template <name>` for scripts. Feature flags alone still mean
  a blank app, so existing scripts see no new question. The tutorial is not available yet and says
  so.
- **The blog template (PRD-62).** Posts, drafts, comments and likes with sign-in, on the shared
  Tailwind kit, with its own e2e. Drafts are visible only to their author, and it refuses to start
  in production without a real `SESSION_SECRET`.
- **Pinned dependencies outside the repo (PRD-62).** A scaffold pins every `@fast/*` dependency and
  writes `overrides` to the release tarballs, so one `@fast` package depending on another resolves
  locally. The blank flow aborts when a release lacks a base package instead of falling back to
  `workspace:*`.

### Fixed

- **CSS arrives with the HTML (PRD-63).** Dev sent no CSS with the server HTML; it now
  inlines every stylesheet SSR has seen, and the client adopts the tag instead of adding a second
  copy. Pre-rendered pages now link their own and their layouts' stylesheets.
- **create-fast exits 1 when stdin closes during a question**, instead of spinning at full CPU.

### Tooling and internal

- A release bundles the starters into create-fast and `verify:scaffold` packs every package, with
  a blog combination.
- Lint ignores `.claude/**`.
- Planning: PRD-68 (Fast's own server without Elysia) and PRD-69 (route queries); the runbook tests
  v1.1.1 and upgrading to it.
- Tags 1.0.0 to 1.1.1 are renumbered 0.1.0 to 0.2.1.

<details><summary>Commits</summary>

- docs(prds): PRD-68 own server without Elysia, PRD-69 route queries
- Merge branch 'feat/starters'
- fix(cli): fast start runs in production by default and fails on a broken manifest
- fix(starters): blog session secret, .env variants, test timeouts, notes
- feat(starters): blog template, verified in repo and from a release
- feat(release): bundle starters into create-fast and pack every package for verify
- feat(create-fast): choose a tutorial, a template or a blank app
- feat(create-fast): pin every @fast dep and override them to release tarballs
- feat(create-fast): list, validate and copy starters
- docs(prd): PRD-62 starters spec and implementation plan
- fix(cli): css arrives with the HTML in dev and on pre-rendered pages
- Merge branch 'docs/runbook-v1.1.1'
- docs(prd): the runbook tests v1.1.1, and upgrading to it

</details>

## v0.2.1 (2026-10-09)

First tagged v1.1.1.

### Fixed

- **create-fast refuses a folder inside the repo that no workspace covers.** Inside the monorepo it
  wrote `workspace:*` dependencies into a folder that nothing linked, so `db:seed` could not find
  `@fast/core/server`. It now accepts only a direct child of a workspace glob and names `apps/` and
  outside the repo as the places that work.
- **A fresh create-fast no longer calls its own templates stale (PRD-61).** When nothing the
  templates teach changed since the last sync, a release carries the sync forward, and says so
  instead of asking for one.

### Docs

- A pre-launch test runbook: scaffold outside the repo, develop, `bind:`, production, and the go or
  no-go for publishing.

### Tooling and internal

- create-fast templates synced with v1.1.0.

<details><summary>Commits</summary>

- Merge branch 'fix/release-message'
- fix(release): say when the template sync was carried forward, instead of asking for one
- Merge branch 'fix/scaffold-in-repo'
- docs(prd): a pre-launch test runbook
- feat(cli): a release carries the template sync forward when nothing changed
- fix(create-fast): refuse a folder inside the repo that no workspace covers
- Merge branch 'sync-create-fast-v1.1.0'
- feat(create-fast): sync templates with v1.1.0

</details>

## v0.2.0 (2026-10-09)

First tagged v1.1.0.

### Breaking changes

- **`bind:value` and `bind:checked` are the one way to bind two way (PRD-59).** In v0.1.0 a bare
  signal or form field under `value=` or `checked=` wrote back. That could not reach store members
  and silently gave existing `value={c}` inputs a write. Now plain `value=` and `checked=` are one
  way, and `bind:` accepts a `state()` signal, a `form()` field, or a store or `For` item member.
  Anything else under `bind:` (a compute, a `.value` read, a literal, `bind:` on a component) fails
  the compile with the file, line and the accepted sources. `value={f.name}` is a type error.
  - How to upgrade: change `value={name}` to `bind:value={name}` and `checked={x}` to
    `bind:checked={x}` wherever the input should write back. `bind()` is deprecated and now returns
    `{ "bind:value": field }`.

### Added

- `bind:checked={todo.done}` on a store or `For` item member, through a get and set box the
  compiler emits (PRD-59).

### Docs

- A launch roadmap for the public beta: name and scope, security by default, a frozen API, publish
  and launch.

### Tooling and internal

- create-fast templates synced with v1.0.1: the db seed hint says `bun run db:seed`. Apps, Studio,
  docs, templates and the e2e binding matrix use `bind:`.

<details><summary>Commits</summary>

- Merge branch 'feat/bind-directive'
- docs(prd): a launch roadmap for the public beta
- feat: bind:value and bind:checked are the one way to bind two way
- feat(create-fast): sync templates with v1.0.1

</details>

## v0.1.1 (2026-09-27)

First tagged v1.0.1.

### Fixed

- **Every command create-fast tells you to run actually runs.** `fast` is not on PATH inside a
  project, so the printed next steps (`fast db:migrate`, `fast dev`) failed. Generated projects now
  get `db:migrate`, `db:seed` and (from a release) `upgrade` scripts, the next steps and README say
  `bun run <script>`, and CLI hints say `bunx fast <command>`.

### Tooling and internal

- create-fast templates synced with v1.0.0: a project installed from a release gets a README
  section on `fast upgrade`. `verify:scaffold` checks for Playwright's Chromium before starting.

<details><summary>Commits</summary>

- fix(create-fast): every command it tells you to run actually runs
- feat(create-fast): sync templates with v1.0.0

</details>

## v0.1.0 (2026-09-26)

First tagged v1.0.0. The first release: everything from the initial commit (2026-03-04) up to
here, 146 commits plus 15 merges.

### Breaking changes

- None: there is no earlier release. Code written against the pre-release tree should know three
  moves: the database helpers (`createDb`, `table`, `column`) left the `@fast/core` barrel for
  `@fast/core/server` so the barrel bundles for the browser; `query()` exposes `data`, `loading` and
  `error` as signals and renames `state` to `status`; and Better Auth telemetry is off unless
  `telemetry: true` is passed to `createAuth`.

### Added

- **Reactivity.** `state()`, `store()` (deep, per-property tracking), `compute()`, `batch()`,
  `query()`, `form()` with nested and array fields, `live()` for SSE and `channel()` for
  WebSockets. Components run once and only the DOM nodes that read a changed signal update (PRDs
  01 to 03, 13 to 15, 26, 27).
- **JSX compiler and DOM.** The oxc-based compiler wraps reactive reads, `Show`, `For`, `Switch`
  and `Match`, portals, lazy loading, delegated and synthetic events (`onClickOutside`,
  `onDebouncedChange` and more), and string `style` props (PRDs 04 to 07, 16, 17, 37). The compiler
  sees `form()` and `query()` results as reactive, so `{f.name.error}` stays live (PRD-59).
- **Routing.** File-based routes with layouts and `Outlet`, `url` and `navigate()`, and SSR, static,
  ISR and PPR render modes (PRDs 08 to 12, 39). One file can serve a page and a JSON API: a module
  is classified by its exports, a `GET` is told from a page by `Sec-Fetch-Dest` with `Accept` as the
  fallback, a missing method answers 405 with `Allow`, and `.server.ts` modules never reach the
  browser (PRD-25, PRD-38). Routes match with an optional trailing slash.
- **Hydration and client.** The server's DOM is adopted, not rebuilt: events, reactive text,
  control flow, SPA links, nav-fetch partials and layouts that keep their state across navigation,
  with mismatch warnings in dev (PRDs 32, 33, 36).
- **Server functions (PRD-47).** Wrap a function in `rpc()` inside a `.server.ts` module and the
  browser can call it with its types; anything unwrapped stays unreachable. Values cross through a
  codec that keeps `Date`, `Map` and `undefined`.
- **Middleware (PRD-48).** `_middleware.ts` files compose by directory depth around pages, route
  handlers, pre-rendered pages, the 404 and `rpc()` calls. Client navigation to a covered path goes
  through the server. `@fast/auth` guards (`requireAuth`, `requireGuest`, `requireRole`,
  `requirePlan`) are middleware.
- **Hot module replacement (PRD-46).** A component or page edit swaps in place and keeps signal
  values; an edit that changes which signals a component creates reloads instead. Stylesheets swap
  without a reload and Tailwind refetches on a hot update.
- **Production build and server (PRD-35, PRD-39).** `fast build` writes a hashed asset manifest,
  pre-renders static routes and bundles the server; `fast start` serves API routes, websockets and
  request discrimination from the same route table as dev, with immutable caching for assets.
- **Packages.** `@fast/auth` (Better Auth with OAuth providers, magic link, OTP, guards and UI
  components, PRDs 22 to 24), `@fast/session`, `@fast/db` and the database CLI (`db:migrate`,
  `db:seed`, PRDs 18, 19), and `@fast/cache` with a memory backend and a Redis one.
- **Fast Studio (PRDs 28 to 30).** A dev dashboard at `/__studio` with a reactivity graph and a
  database panel (schema, migrations, query runner, seed), and a floating launcher on dev pages.
- **Dev server (PRD-34).** An error overlay and a source-mapped error page.
- **create-fast.** `bun create fast` asks for a name and options: Tailwind with a shadcn-style UI
  kit, SQLite with a `/todos` page backed by `rpc()`, and opt-in auth with an `/admin` page guarded
  by middleware.
- **Local releases (PRD-61).** `bun run release` bumps every package together, tags and packs
  tarballs into `~/.fast/releases`. `fast dev`, `build` and `start` say when a newer release
  exists, `fast upgrade` moves an app to it, and `fast --version` prints the version.

### Fixed

- Compiler-built apps were dead after hydration: clicks, inputs and store changes did not update the
  DOM (PRD-36).
- `route.ts` APIs were not served in dev, `url` was empty during SSR, and `db:migrate` used the
  wrong path.
- A reactive value forwarded through a component rendered `[object Object]` in an input.
- The `@fast/core` barrel could not be bundled for the browser.
- SSR and client compiled with different devtools flags when Studio was on.
- Sockets opened during SSR, so `/ws` pages answered 500; `channel()` takes a relative path.
- Websocket routes had a doubled `/ws` prefix.
- Five fixes found building a social app: layout bindings after hydration (`query()` now transfers
  its server result with a `key`), `key` dropped in SSR output, `ws.send()` crashing the dev server,
  `broadcast()` echoing to the sender (`broadcastAll()` added), and the browser `bun:sqlite` stub.
- SSR transform failures are reported instead of serving untransformed source.
- `fast build` failed with EISDIR on `@fast/*` subpaths.
- The HMR registry no longer reaches production bundles.
- A catch-all middleware path must consume a segment, as `:param` does.
- `db:seed --reset` restarts AUTOINCREMENT ids, so a reseed matches a fresh database.
- A scaffolded project could not install, failed type-check, and its imports were broken.
- A rejected release commit leaves the tree as it found it, and release git calls ignore a
  `GIT_INDEX_FILE` inherited from a hook.

### Performance

- Signals no longer allocate a snapshot array on every notification, and snapshot buffers are
  pooled by depth instead of per signal.
- The compiler hoists rope materialization.

### Docs

- A framework reference covering the full API, each page with the API, why, how to use, a
  comparison with Next.js, Astro and TanStack Start, and examples. A rewritten Get Started section.
- What the compiler treats as reactive is stated, `bind()` is deprecated, and `state()` is
  documented as comparing values with `Object.is`.
- Published gap lists separate deliberate constraints from gaps.
- Planning: PRDs 32 to 36, 46 to 48 and 59, the gap-closure roadmap, and a secure-by-default
  phase.

### Tooling and internal

- Biome replaced by oxlint and oxfmt (PRD-45); the toolchain moves to TypeScript 7; husky
  pre-commit runs the full gate without rewriting files mid-commit.
- CI runs app tests, type-checks apps and audits the client bundle at build; e2e suites run against
  built apps; the Redis adapter is tested without a Redis server.
- `prds/INDEX.md` is generated and checked by the gate.
- Example apps: riffline (social), blog and a playground; aura-home and other sample apps removed.
- A `/sync-create-fast` skill and `bun run verify:scaffold`.

<details><summary>Commits</summary>

- docs(prd): PRD-61 passes, and what running it found
- fix(cli): release git calls ignore a GIT_INDEX_FILE inherited from a hook
- test(create-fast): the newest-release check no longer depends on template sync state
- fix(cli): a rejected release commit leaves the tree as it found it
- feat: local releases, update notices, fast upgrade, and a create-fast sync skill
- feat(create-fast): scaffold what the framework can do now
- Merge branch 'chore/prd-39-regression'
- Merge branch 'feat/reactive-binding'
- Merge branch 'feat/middleware'
- docs(prd): PRD-39 task 13 passes, every app built and every suite green from a fresh checkout
- test(e2e): prepare each suite before its dev server boots, not after
- fix(cli): db:seed --reset restarts AUTOINCREMENT ids, so a reseed matches a fresh one
- docs: say what the compiler actually treats as reactive, and deprecate bind()
- docs(prd): PRD-48 passes, and what running it found
- feat: middleware reaches the client, the auth guards, and the gap lists
- refactor(playground): drop the PRD-59 workarounds from the form and bind pages
- test(e2e): prove the binding matrix in a browser, server rendered and after client nav
- feat(core): bind value= and checked= two way when h() receives a writable box
- feat(core): an rpc call runs the chain of the directory it was written in
- feat(cli): one dispatcher, one chain, and the paths it must never cover
- feat(compiler): pass a writable box through value= and checked=, so h() can bind two way
- feat(compiler): see form() and query() as reactive roots, so {f.name.error} stays live
- docs(prd): PRD-48 tasks 1 and 2 pass
- feat(core): the onion, and what it refuses to accept from a middleware
- fix(core): require a catch-all to consume a segment, matching :param
- feat(core): find every _middleware.ts, and refuse to serve what will not load
- docs(prd): two pre-flight rulings on the PRD-48 plan
- docs(prd): implementation plan for PRD-48
- docs(prd): plan secure-by-default as a phase, for review
- docs(prd): PRD-48 middleware
- chore(apps): a playground app, with the PRD-59 form repro
- docs(prd): PRD-59 reactive reads and two-way input binding
- feat(cli): refetch the Tailwind stylesheet on a hot update
- fix(prds): the completeness rule was keyed on a word every line can use
- chore(prds): wire the guard into the gate, and give it the teeth it claimed
- docs(prd): split the reclassified row, and a check so this stops happening
- docs(prd): a gap with no PRD to close it, and a table that miscounted itself
- docs: the hydration reload was filed as a decision, and it is a gap
- docs: a third reload case, and a solution note the code had overtaken
- docs: three pages still described a framework from before PRD-46 and PRD-47
- docs(prd): record what the cleanup actually did, and where the plan was wrong
- docs(prd): the gap roadmap described a repository that has moved on
- chore(core): one dead export removed, and three that only looked dead
- chore(prds): generate the index, and collapse three folders holding two specs
- chore: delete two sample apps that demonstrated nothing, or the wrong thing
- chore: remove the second documentation set and three other root leftovers
- feat: wire server functions end to end, and document them
- docs: separate deliberate constraints from gaps, and fix a stale line
- feat(core): a wrapped export becomes a caller in the client build
- feat(core): the RPC registry and the one endpoint it answers through
- feat(core): rpc() marks a function callable, and names it without a path
- feat(core): a value codec for the server boundary
- docs(prd): PRD-47 server functions
- docs(prd): map every published gap to the PRD that closes it
- docs(prd): roadmap for closing every documented gap
- fix(core): hot-swap the page component, which is the one people edit
- docs(prd): record what a browser actually does, and what still reloads
- feat(cli): deliver a component edit as a hot update, not a reload
- feat(core): turn a re-imported module into swapped components
- fix(compiler): a page's own components were invisible to the swap
- fix(cli): keep the HMR registry out of production bundles
- feat(core): swap a mounted component, and refuse when it would be wrong
- feat(cli): import graph, so editing a shared module updates its importers
- feat(compiler): component ids and state signatures behind a dev flag
- docs: state() does compare, and the reference page said it does not
- feat(core): dev-only registry of mounted component instances
- docs(prd): PRD-46 hot module replacement
- fix(cli): style edits still reloaded, and Tailwind served stale CSS
- feat(cli): swap stylesheets in place instead of reloading the page
- fix(create-fast): a scaffolded project failed type-check and the CLI docs pointed at source
- fix(create-fast): a scaffolded project could never be installed
- docs: framework reference covering the full API surface
- docs: components and events reference
- docs: reactivity reference with why, comparison and examples
- test(cache): cover the redis adapter without a redis server (#13)
- Merge pull request #12 from tusharjain3105/feat/production-routing
- Merge pull request #11 from tusharjain3105/chore/ci-gaps
- test(riffline): give assertions a budget that fits argon2
- test(riffline): run the e2e suite against a built app, and fail the build that would break it
- feat(cli): serve API routes and websockets in production
- feat(cli): one route table, buildable from a scan or a manifest
- chore(ci): run app tests, type-check apps, and audit the client bundle at build
- Merge pull request #10 from tusharjain3105/feat/unified-routes
- Merge pull request #9 from tusharjain3105/feat/riffline
- fix(cli): resolve @fast/* subpaths to files, never directories
- chore(prd-38): mark all tasks complete
- docs(riffline): record the four framework findings from PRD-38
- docs(routing): describe classification by export, discrimination, and .server modules
- fix(cli): report SSR transform failures instead of serving untransformed source
- wip(prd-38): unified routes, request discrimination, bundle split
- feat(riffline): social app exercising the whole framework, plus five framework fixes
- Merge pull request #8 from tusharjain3105/fix/routing-ws
- fix(core,cli): drop the doubled /ws prefix from websocket routes
- fix(core): match routes with an optional trailing slash
- Merge pull request #7 from tusharjain3105/fix/realtime-ssr
- fix(blog): gate and scope draft listing; record eager route-query bug
- fix(core): don't open sockets during SSR; let channel() take a relative path
- Merge pull request #6 from tusharjain3105/fix/precommit-format-drift
- fix(tooling): stop the pre-commit hook rewriting files mid-commit
- Merge pull request #5 from tusharjain3105/fix/scaffold-templates
- fix(create-fast): repair the scaffolded app's imports and dependencies
- Merge pull request #4 from tusharjain3105/chore/oxfmt-drift
- style: apply oxfmt to two files the pre-commit hook missed
- Merge pull request #3 from tusharjain3105/chore/toolchain-current
- Merge pull request #2 from tusharjain3105/feat/create-fast-prompt
- perf(core): pool snapshot buffers by depth instead of per signal
- fix(cli): compile SSR and client with the same devtools flag; test(core): lock depth-0 layout hydration
- fix(auth): default Better Auth telemetry to off; perf(compiler): hoist rope materialization
- fix(core): make the @fast/core barrel browser-safe
- perf(core): stop allocating a snapshot array on every notification
- chore(tooling): move toolchain to current, adopt TypeScript 7
- fix(core): resolve nested reactives for input value bindings ([object Object])
- feat(apps/blog): cookie-session auth: signup/login/logout, gated authoring
- feat(apps): blog example app: articles, drafts, comments, likes
- fix(cli,core): serve route.ts APIs in dev, populate url on SSR, fix db:migrate path
- feat(create-fast): interactive options: Tailwind + shadcn-style UI, SQLite, extras
- feat(cli): floating Studio launcher injected into dev pages
- feat(create-fast): prompt for the app name when none is given
- Merge pull request #1 from tusharjain3105/feat/api-routes-prd-25
- fix(cli): link fast + create-fast bins via root devDependencies
- docs: rewrite Get Started section + correct Studio URLs
- feat(studio): Database panel (PRD-30): schema, migrations, query runner, seed
- feat(studio,core): reactivity graph bridge + Studio panel (PRD-29 tasks 4-5)
- feat(studio,core): Fast Studio Tier 1 (PRD-28) + reactivity devtools (PRD-29 1-3)
- fix(core,cli): event + reactivity hydration for compiler-built apps (PRD-36.1-3)
- feat(core,cli): public API exports + create-fast scaffolding (PRD-36.4-5)
- style: reformat repository with oxfmt (PRD-45)
- chore(tooling): migrate Biome → oxlint + oxfmt (PRD-45)
- feat(cli): production build pipeline: asset manifest, static prerender, server bundle, immutable caching (PRD-35)
- feat(core): client bootstrap: entry selection, SPA links, nav-fetch, error handlers (PRD-33)
- feat(cli): dev error overlay + source-mapped error page (PRD-34.5)
- docs(prd-32): defer control-flow hydration adoption (32.5) with rationale
- feat(core): hydration mismatch detection + lock-in tests (PRD-32.1-4)
- docs(prds): author SPECs for client-runtime PRDs 32-36
- feat(apps): aura-home example app + website landing updates
- feat(core,cli): client-runtime hydration pipeline
- test(core): PPR stability + correctness hardening (PRD-38)
- feat(auth): auth UI components (PRD-24)
- feat(auth): OAuth providers, magic link, OTP, guards + user fields (PRD-23)
- feat(core): API routes + dual-response GET (PRD-25)
- refactor(query): complete reactive-signal redesign + migrate tests
- refactor: clean up whitespace and formatting in peek example page
- refactor: update withTracking to return values and improve compute.peek() stale evaluation logic
- refactor: transition event modifiers to array syntax and add bun:sqlite client-side stub
- fix: prevent body stream drainage in auth routes by setting type to none in Elysia hook
- feat: implement WebSocket and SSE support, add reactive channel primitives, and remove legacy example package.
- feat: Introduce synthetic event registration and routing, enhance compiler import injection for core utilities, and update CLI with new functionalities.
- feat: Introduce synthetic event registration and routing, enhance compiler import injection for core utilities, and update CLI with new functionalities.
- refactor: Overhaul website examples by removing `my-app`, adding new reactivity demonstrations, and updating core reactivity and compiler components.
- feat: Add a mock UI blog section to the website and implement new control flow components in the core framework.
- feat: Implement CSS processing in the CLI, add server-side style context, and refine DOM style reactivity cleanup.
- chore: setup pre-commit hooks with husky
- fix: Correct compiler's event registration for elements following JSX expressions or comments and enable website layout event handlers.
- feat: Implement client-side hydration for reactive props and events, including style reconciliation and input value updates.
- feat: Initialize website application with pages, PRDs, and SSR support for core control flow components.
- feat: streamline monorepo development with a new setup guide, workspace dependencies, and dynamic CLI core imports.
- feat: Introduce new `auth` package, enhance server-side rendering and reactivity in `core`, add CLI render modes, and establish a rendering playground application.
- feat: Introduce session management, database adapters, lazy loading, router enhancements, and e2e testing infrastructure.
- feat: implement client-side hydration and transpiling dev server
- feat: initial commit with Fast framework, CLI, and docs server

</details>
