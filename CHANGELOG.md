# Changelog

Releases before 0.2.2 were first tagged 1.0.0 to 1.1.1 and renumbered while Fast is unreleased.

Each release lists what changed for someone building on Fast, grouped by kind, with the PRD that
specified it where there is one (`prds/prd-NN-*/`). The raw commit subjects sit under each release
in a collapsed Commits list. `bun run release` turns the Unreleased section into the next release.

## Unreleased

## v0.4.4 (2026-12-04)

<details><summary>Commits</summary>

- feat(create-fast): sync templates with v0.4.3

</details>

## v0.4.3 (2026-12-04)

<details><summary>Commits</summary>

- docs(prds): PRD-153 done, tasks 4 and 5 closed
- fix(cli): Bun's params only for patterns whose static segments the URL parser keeps (PRD-153)
- chore(bench): CPU budget from the run after the pattern params fix (PRD-153)
- feat(bench): the CPU guard names failing routes, drives Fast and Elysia only, runs as bench:guard (PRD-153)
- perf(cli): a pattern route takes its params from Bun's match where they are Fast's (PRD-153)
- docs(prds): PRD-54 done, tasks 1, 3 and 4 pass
- fix(cli): order migrations by number; db:new never overwrites (PRD-54)
- feat(create-fast): the db template teaches adding a column (PRD-54)
- docs(db): document db:new and the add-a-column walkthrough (PRD-54)
- feat(cli): fast db:new creates the next numbered migration pair (PRD-54)

</details>

## v0.4.2 (2026-11-26)

<details><summary>Commits</summary>

- feat(create-fast): sync templates with v0.4.1

</details>

## v0.4.1 (2026-11-26)

<details><summary>Commits</summary>

- docs(prds): PRD-160 follow-up, browser-only loads
- fix(cli): no probe file left on exit; docs and scaffold check follow the load rule
- test(core): sanitizer timing tests hold under load
- fix(cli): fast dev prints Server active only once its watchers are armed
- fix(cli): a load only the browser runs does not make a page ssr

</details>

## v0.4.0 (2026-11-25)

<details><summary>Commits</summary>

- fix(create-fast): keep answers that arrive before their question is drawn
- Merge branch 'main' into feat/prd-164-markdown
- docs(prds): PRD-164 done, tasks 2 and 3 pass
- docs: Markdown content, and the blog starter's about page as .md (PRD-164 task 3)
- fix(compiler,cli): PRD-164 task 2 review follow-ups
- docs(prds): PRD-164 task 1 passes, solution note
- feat(cli,core,compiler): Markdown pages, overrides and HMR (PRD-164 task 2)
- feat(compiler,cli,core): compile .md imports to Fast JSX (PRD-164 task 1)
- Merge branch 'main' into fix/show-when-types
- fix(core): Show and Match take any when, judged by truthiness; a getter is read
- Merge branch 'main' into feat/prd-163-inner-html
- docs(prds): PRD-163 done, task 3 passes
- docs: inserting HTML with innerHTML and sanitizeHtml (PRD-163 task 3)
- fix(core,cli): innerHTML security re-review follow-ups (PRD-163)
- Merge branch 'main' into feat/prd-162-typed-database
- docs(prds): PRD-162 done, tasks 3 and 4 pass
- fix(cli): PRD-162 task 3 review: name clashes, trailing comments, wrapping chips
- docs: typed database docs, db template and blog on the table API (PRD-162 task 4)
- feat(cli): Studio and MCP read and write PRD-162 columns (PRD-162 task 3)
- docs(prds): PRD-162 task 2 passes, solution note
- fix(core): PRD-162 task 2 review: paging input, bounded statement cache, composite unique
- feat(core): typed table API, db.sql and inferred row types (PRD-162 task 2)
- docs(prds): PRD-163 task 2 passes, solution note
- fix(core,cli): sanitizeHtml security review follow-ups (PRD-163 task 2)
- docs(prds): PRD-162 task 1 passes, solution note
- fix(core,cli): PRD-162 task 1 review: CHECK matching, sql values, one transaction
- fix(flows): final step errors are not resent; flows added under fast dev start the runner
- feat(core,cli): uuid, boolean, timestamp, json and enum columns with constraints (PRD-162 task 1)
- feat(core): sanitizeHtml, an allowlist HTML sanitizer (PRD-163 task 2)
- Merge branch 'main' into feat/prd-162-typed-database
- docs(prds): PRD-163 task 1 passes, solution note
- fix(core): innerHTML review follow-ups (PRD-163 task 1)
- feat(core,compiler): the innerHTML prop with trustedHtml (PRD-163 task 1)
- Merge branch 'main' into feat/prd-163-inner-html
- docs(prds): PRD-161 done, task 3 passes
- docs: linking with routes, templates and the blog starter use routes (PRD-161 task 3)
- fix(cli): routes map delivery review follow-ups (PRD-161 task 3)
- docs(prds): PRD-163 insert trusted HTML, PRD-164 Markdown components
- docs(prds): PRD-161 task 2 passes, solution note
- feat(core,cli): the routes object at runtime in dev, build and start (PRD-161 task 2)
- docs(prds): PRD-161 task 1 passes, sibling-folder decision, solution note
- feat(core,cli): a file beside its folder is the folder's index in routes (PRD-161 task 1)
- feat(core,cli): routes object keys, collisions and generated type (PRD-161 task 1)
- Merge branch 'main' into feat/prd-161-routes-object
- Merge branch 'main' into feat/prd-160-static-by-default
- docs(prds): PRD-160 done, task 4 passes
- docs: static by default, the rendering docs and templates (PRD-160 task 4)
- docs(prds): PRD-160 task 3 passes, solution note
- fix(cli): PRD-160 task 3 review (in-flight edits, suggestions under render.default ssr, trusted dev record)
- docs(prds): PRD-160 task 2 passes, preference decision, solution note
- feat(cli): fast dev serves each page in its resolved mode, frozen-value warnings (PRD-160 task 3)
- docs(prds): PRD-162 special columns and a typed table API
- fix(cli): directory imports resolve in the browser
- fix(cli): PRD-160 task 2 review (route-table tests, preference reads, per-path modes)
- feat(cli): fast build resolves undeclared pages and pre-renders the static ones (PRD-160 task 2)
- docs(prds): PRD-161 typed routes object
- docs(prds): PRD-160 task 1 passes, solution note
- fix(cli): resolve render modes in a short-lived subprocess
- docs(prds): PRD-160 task 1 review decisions (middleware never run, imports tracked)
- fix(cli,core): resolve render modes without running middleware, tracking imports
- feat(cli): resolveRenderMode decides static or ssr for undeclared pages
- feat(core): strict request-read tracking records url reads and data loads
- docs(prds): PRD-160 static by default, resolved from tracked reads
- fix(core): a For row that returns a function stays reactive
- fix(core): For types each item from each

</details>

## v0.3.1 (2026-11-22)

<details><summary>Commits</summary>

- Merge branch 'main' into feat/prd-85-live-canvas
- docs(prds): PRD-85 done, task 5 passes, solution note and roadmaps
- test(e2e): PRD-85 task 5 review follow-ups
- fix(core): every bind: source reads untracked at bind time
- fix(core,cli): a bound input keeps focus inside a reactive branch; the plan thread keeps its scroll
- fix(cli): Studio onboarding never sticks on an over-long plan or a repeated answer
- fix(core): live() closes a failed EventSource before reconnecting (PRD-85)
- test(e2e): PRD-85 task 5, dev only and cheap
- docs(prds): PRD-85 task 4 passes, solution note
- fix(core): live() closes a failed EventSource before reconnecting (PRD-85)
- feat(studio): Live view in the App area (PRD-85)
- docs(prds): PRD-85 task 3 passes, solution note
- fix(studio): mini studio review follow-ups (PRD-85)
- feat(studio): mini studio replaces the launcher (PRD-85)
- docs(prds): PRD-85 task 2 passes, solution note
- fix(studio): history teardown, socket identity and document timings (PRD-85)
- fix(studio): page on client navigation, studio: false and tab cap (PRD-85)
- docs(prds): PRD-85 records the dev fetch wrapper for trace ids
- feat(studio): two-way browser bridge with actions, traces and live API (PRD-85)
- docs(prds): PRD-85 re-baselined on main after PRD-154
- Merge main into feat/prd-85-live-canvas
- test(cli): strip PRD-85 dev tags in markup assertions
- test(bench): ignore the per-response CSP nonce in the fast /ssr shell check
- Merge main into feat/prd-85-live-canvas
- docs(prds): PRD-85 task 1 done
- fix(compiler): instance roots follow returns, strip never joins statements (PRD-85)
- fix(compiler): stripped handlers keep their lines so dev tags agree (PRD-85)
- feat(compiler): dev source tags for Studio Live (PRD-85 task 1)
- docs(prds): approve PRD-85 decisions
- docs(prds): draft PRD-85, Studio Live canvas and mini studio

</details>

## v0.3.0 (2026-11-20)

### Security

- **Shields from Fast's signed advisory feed (PRD-159).** `fast start` and `fast dev` refuse
  exploit-shaped requests named by a verified advisory, ahead of routing and middleware, for the
  severities `security.autoPatch` enables (critical by default). `fast dev` now reads the feed too
  and caches it in `.fast/cache/advisories.json`. Turn it off with `security.autoPatch: false` or
  `FAST_ADVISORY_FEED=off`. No production key is pinned yet, so no feed is trusted or fetched until
  the feed goes live. See `docs/security/patches.mdx`.

<details><summary>Commits</summary>

- Merge pull request #63 from tusharjain3105/feat/prd-153-targeted
- bench(server): list elysia-batteries before elysia-secure-batteries (PRD-153)
- docs(prds): PRD-153 targeted fixes: results, equal-security ledger, task 3 passes
- bench(server): Elysia with equal security, security conformance, three rows (PRD-153)
- bench(server): like-for-like row and a CPU-per-request guard (PRD-153)
- perf(cli): a pattern route reads its pathname without parsing the URL (PRD-153)
- perf(cli): pages under middleware take the compiled page path (PRD-153)
- docs(prds): PRD-153 re-planned around the ledger's measured costs
- Merge pull request #62 from tusharjain3105/feat/prd-153-ledger
- docs(prds): PRD-153 cost ledger: stop for the compiled pipeline as planned
- bench(server): ledger groups, JSON body prototype and the profile pass (PRD-153)
- bench(server): PRD-153 cost ledger harness, CPU per request with per-stage ablations
- docs(prds): PRD-153 re-planned as a compiled route pipeline, cost ledger first
- Merge pull request #61 from tusharjain3105/feat/prd-153-round2
- docs(prds): PRD-153 round 2 solution note, PRD-68 points to it
- perf(cli): a handler under middleware is answered from Bun's match, inside the chain (PRD-153)
- perf(cli): a bodied request CSRF and the cap pass is answered in one closure (PRD-153)
- perf(core): middleware dispatch hands promises on instead of awaiting per layer (PRD-153)
- perf(cli): a pattern route's handler is answered from Bun's match, not the whole table (PRD-153)
- Merge pull request #60 from tusharjain3105/fix/bench-conformance
- fix(bench): read Fast's chunk hashes as zeros in server conformance, report exclusions
- Merge pull request #59 from tusharjain3105/feat/prd-154-entry
- docs(prds): PRD-154 Enter defaults to Studio, confirmed by the user
- fix(cli): every workbench area leaves room for the floating Claude bar (PRD-154 step 5 review)
- docs(prds): PRD-154 step 5 done, solution note
- docs: Studio entry from bun create fast, Project settings, and Studio in PRODUCT.md (PRD-154 step 5)
- feat(cli): Project settings in the workbench (PRD-154 step 5)
- feat(cli): Project settings re-describe, and Studio's base gets onboarding (PRD-154 step 5)
- feat(create-fast): ask Build in Studio or in the terminal (PRD-154 step 5)
- Merge pull request #58 from tusharjain3105/feat/prd-159-patch-cli
- docs: fast patch reference, drift, and the going-live checklist (PRD-159 task 5, not done)
- feat(studio): show advisory and patch drift lines in Studio's status (PRD-159 FR5)
- feat(cli): fast patch lists advisories and moves @fast/* to the fix (PRD-159 FR5)
- Merge pull request #57 from tusharjain3105/feat/prd-159-shields
- docs: shield review fixes, fast dev reads the feed (CHANGELOG), PRD-159 solution note
- fix(cli): shield stage review fixes (PRD-159 FR4)
- fix(core): shield review fixes in matching (PRD-159 FR4)
- test(e2e-prod): a critical shield from a test-key-signed feed; docs and PRD-159 task 4 done
- feat(cli): shields at the request boundary of fast start and fast dev (PRD-159 FR4)
- feat(core): shield matching from the verified feed (PRD-159 FR4)
- Merge pull request #56 from tusharjain3105/feat/prd-159-swap
- fix(cli): verified in-memory overlay, confirmed loads, health for load balancers (PRD-159 FR3)
- fix(cli): patch store review fixes (PRD-159 FR3)
- docs: security patches page, deploy kit patches volume, PRD-159 task 3 done
- feat(cli): fast start supervises workers and swaps in patches with no downtime (PRD-159 FR3)
- feat(cli): download, check and unpack patch releases (PRD-159 FR3)
- feat(core): patch selection, loader updates and the test key hook (PRD-159 FR3)
- Merge pull request #55 from tusharjain3105/feat/prd-159-autopatch
- docs(prds): PRD-159 review fixes in the solution note
- fix(cli): one @fast/core per server, sign-in stub on the binary, exact boot shim match (PRD-159)
- fix(core): advisory feed review fixes (PRD-159)
- docs(prds): PRD-159 autoPatch critical default documented, hardening and PM answers in the solution note
- fix(create-fast): @fast/cli is a dependency, so a production install starts the server bundle (PRD-159)
- fix(core): harden the advisory feed per security review (PRD-159)
- docs(prds): PRD-159 tasks 1 and 2 done, solution note
- feat(cli): fast start checks the advisory feed in the background (PRD-159)
- feat(config): security.autoPatch typed and validated (PRD-159 FR5)
- feat(core): signed advisory feed verifier, loader and signing script (PRD-159 FR2)
- feat(cli): fast build keeps @fast/* out of the server bundle (PRD-159 FR1)
- Merge pull request #54 from tusharjain3105/prd/159-review
- docs(prds): PRD-159 takes the plan security review's hardening
- Merge pull request #53 from tusharjain3105/feat/prd-154-build
- docs(prds): PRD-154 step 4 done, solution note
- feat(cli): Studio's dev server runs in a sandbox (PRD-154 review)
- fix(cli): a build's dev sign-in works only in the dev server Studio starts
- fix(cli): a build's sign-in is dev-only and production refuses it (PRD-154 review, MEDIUM)
- fix(cli): Studio turns may not edit CLAUDE.md, .gitignore or the dev server's state (PRD-154 review)
- fix(core): a pinned flow version runs only the code stored for it (PRD-154 review, MEDIUM)
- fix(cli): checkpoints and the build screen keep .env values out (PRD-154 review, MEDIUM/LOW)
- fix(cli): the build diff reads paths literally and never through a link (PRD-154 review, LOW)
- fix(cli): Studio's checks after a build turn run in a sandbox (PRD-154 review, HIGH)
- fix(cli): Studio keeps its state outside the app (PRD-154 review, HIGH)
- feat(cli): Studio hides the app's .env values in what it shows and keeps (PRD-154 step 4 review)
- fix(cli): sandboxed commands in a Studio turn may read .env (PRD-154 step 4 review)
- chore: ignore test-results-keep/
- fix(cli): Studio runs the app's own fast dev (PRD-154 step 4 review)
- fix(cli): the client bundle audit never stats a file it skips
- fix(cli): Studio turns can build and migrate the app (PRD-154 step 4 review)
- docs: Studio's Build it, Viewing as and History (PRD-154 step 4)
- feat(cli): the build screen, Viewing as and History in the workbench (PRD-154 step 4)
- feat(cli): Build it builds the plan on a branch with Claude, then checks it itself (PRD-154 step 4)
- feat(cli): dev-only role sign-in for Studio's app frame (PRD-154 step 4)
- feat(cli): build branches, keep, discard, undo, rewind and preview in git (PRD-154 step 4)
- feat(cli): share create-fast's blank scaffold as a function (PRD-154 step 4)
- Merge pull request #52 from tusharjain3105/prd/159-autopatch
- docs(prds): PRD-159 becomes autopatch, with the user's feed and key decisions
- Merge pull request #51 from tusharjain3105/prd/159-deploy-table
- docs(prds): PRD-159 says what layer 0 saves per deployment kind
- Merge pull request #50 from tusharjain3105/prd/159-security-patches
- docs(prds): PRD-159 security fixes reach running apps without a redeploy
- Merge pull request #49 from tusharjain3105/feat/prd-154-onboarding
- docs(prds): PRD-154 step 3 done, solution note
- fix(cli): hold attachments to their type's limit and never write through a link (PRD-154 review 6)
- fix(cli): Stop during the first planning turn returns to the prompt (PRD-154 review 5)
- fix(cli): revalidate the saved onboarding plan on load (PRD-154 review 4)
- fix(cli): refuse blueprint edits while Claude updates the plan (PRD-154 review 3)
- fix(cli): drop a planning turn's outcome once its plan was reset (PRD-154 review 2)
- fix(cli): refuse plan names and paths the build tools could not write (PRD-154 review 1)
- docs: fast studio onboarding
- feat(cli): AI-native onboarding in fast studio
- feat(cli): onboarding service with a persisted, resumable plan
- feat(cli): read-only describe-first planning turn
- feat(cli): onboarding question graph and plan schema
- Merge pull request #48 from tusharjain3105/chore/release-0.2.3

</details>

## v0.2.3 (2026-11-08)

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

<details><summary>Commits</summary>

- Merge pull request #47 from tusharjain3105/feat/prd-154-studio-shell
- docs(prds): PRD-154 step 2 solution note
- fix(cli): what verifying against the real claude found
- fix(cli): a turn reads as finished only once its files are listed
- test(cli): a turn in a repo whose git config names a program runs no git
- fix(cli): cap what a Claude turn can make Studio keep, and throttle its writes
- fix(cli): end a Studio turn's whole process tree, with a timeout
- fix(cli): give the claude process a minimal environment
- fix(cli): keep Studio's cookie from the app frame and trust only its messages
- fix(cli): never put secrets in a Studio checkpoint
- fix(cli): run a Studio turn's checks and tests in Claude Code's sandbox
- fix(cli): load only Studio's own Claude settings in a turn
- fix(cli): keep Claude's writes out of git, packages and secrets, and harden Studio's git
- test(cli): give the flow step-path reload 30 s under parallel load
- feat(cli): Studio workbench shell served by fast studio
- feat(cli): Claude bridge for fast studio
- Merge pull request #46 from tusharjain3105/feat/prd-154-studio
- docs(prds): PRD-154 step 1 done, solution note
- fix(docs): fast studio's security limits and hardened build tools
- fix(cli): body limits, [::1] binding and an atomic provenance ledger
- fix(cli): keep Studio's post-token redirect on Studio
- fix(cli): create Studio's session file 0600 and its folder 0700
- fix(cli): refuse reserved words and keep only generated code that parses
- fix(cli): fast studio cleans up on every exit and after a dead Studio
- fix(cli): add_route writes a page title only as a string literal
- fix(cli): never write through a symlink in Studio's build tools
- fix(cli): redact secrets in read_config by word, whole value and URL
- docs: fast studio and the Fast MCP server (PRD-154)
- feat(cli): fast studio supervisor (PRD-154 FR1)
- feat(cli): Fast MCP server and its tools (PRD-154 FR7)
- refactor(create-fast): generators as importable functions
- docs(prds): PRD-154 design approved, Claude surfaces, build order
- Merge pull request #45 from tusharjain3105/feat/prd-69-lazy-routes
- docs(prds): PRD-69 done, solution note, roadmap
- fix(core): one full load for a failed route load under a kept layout (PRD-69 review 4)
- fix(core): fetch a lazy route's data alongside its modules (PRD-69 review 3)
- fix(core,cli): give a built page's modulepreload links the CSP nonce or hash (PRD-69 review 2)
- fix(cli): content-hash every client file and cache only hashed ones forever (PRD-69 review 1)
- feat(core,cli): load route modules when their route is visited (PRD-69)
- Merge pull request #44 from tusharjain3105/feat/prd-88-route-types
- docs(prds): PRD-88 done, solution note, roadmap
- docs: CHANGELOG for PRD-88 (PRD-88 review 6)
- fix(cli): cover CSRF, body caps and prototype fields for lazy bodies (PRD-88 review 5)
- docs: publish() to a topic no socket joined is not schema-checked (PRD-88 review 4)
- fix(core): amortize the publish() topic pruning (PRD-88 review 3)
- fix(cli): parse a form body once, from its bytes (PRD-88 review 2)
- fix(cli): fast types writes route types so a fresh app type-checks (PRD-88 review 1)
- feat(cli): parse the body only for a handler that reads it (PRD-88 FR4)
- feat(core): publish() typed from socket topics, typed<T>() message types (PRD-88 FR3)
- feat(cli): generated ./$types per route, typed without the path (PRD-88 FR2)
- feat(core): export const path takes [id] and [...rest], refuses :id and *rest (PRD-88 FR1)
- Merge pull request #43 from tusharjain3105/docs/prd-154-ai-native
- docs(prds): PRD-154 AI-native: Claude builds with Fast's MCP tools, build on a branch, proof panel
- Merge pull request #42 from tusharjain3105/docs/prd-154-decisions
- docs(prds): PRD-154 approved: onboarding model, describe first, positioning; on the launch roadmap
- Merge pull request #41 from tusharjain3105/docs/prd-154-studio
- docs(prds): PRD-154 Studio workbench (draft) and the 50-site reality check
- Merge pull request #40 from tusharjain3105/feat/prd-130-deploy-kit
- docs(prds): PRD-130 done, solution note, roadmap
- fix(cli): shutdown signal handlers before the server listens, a second signal quits (PRD-130 review 4)
- fix(scripts): verify:scaffold fails on an actionlint that is installed but broken (PRD-130 review 3)
- fix(cli): server.health refuses /__ paths and a public file at its path (PRD-130 review 2)
- fix(create-fast): .dockerignore patterns match at any depth (PRD-130 review 1)
- fix(create-fast): no template-curly lint warnings in the deploy files (PRD-130)
- feat(create-fast): a GitHub Actions workflow and the Deploying docs (PRD-130 task 3)
- feat(create-fast): ask "Add deployment files (Dockerfile, CI)?" (PRD-130 task 2)
- feat(cli): opt-in server.health route, 503 once shutting down (PRD-130 task 1)
- Merge pull request #39 from tusharjain3105/feat/prd-128-manifest
- docs(prds): PRD-128 done, solution note, roadmap
- fix(cli): the icon check matches what the public folder serves (PRD-128 review 4)
- fix(cli): a color function needs a number and no newline (PRD-128 review 3)
- fix(cli): pin manifest-src with a user source and the app block on (PRD-128 review 2)
- fix(cli): a root dynamic route no longer shadows the generated files in fast dev (PRD-128 review 1)
- feat(create-fast): every scaffold ships the app block and an icon set; docs (PRD-128)
- feat(cli): manifest.webmanifest served and built, and the app tags in every shell (PRD-128)
- feat(core,cli): app config block, validated, with each icon file checked (PRD-128)
- Merge pull request #38 from tusharjain3105/feat/prd-127-seo
- docs(prds): PRD-127 done, solution note, roadmap
- fix(cli): sitemap.xml holds at most 50,000 URLs
- fix(cli): refuse params() values that are not a URL segment
- fix(cli): a params() that throws leaves its page out of sitemap.xml
- fix(core): canonical URL drops a trailing slash, as the sitemap does
- fix(cli): pre-rendered paths encode param values, matching canonical and sitemap
- docs: SEO page; the website and the blog starter adopt the seo block
- feat(create-fast,cli): "Set up SEO?" writes placeholders, fast build names them
- feat(cli): sitemap.xml and robots.txt generated from the route table
- feat(core,cli): SEO head tags in every shell, nav partial and client navigation
- feat(core,cli): seo config block, page description and image resolved like titles
- Merge pull request #37 from tusharjain3105/fix/server-bundle-start
- fix(cli): the server bundle starts the production server
- Merge pull request #36 from tusharjain3105/feat/prd-129-typed-env
- docs(prds): PRD-129 done, solution note, roadmap
- docs: the env compile check does not follow shadowing (PRD-129 review 7)
- fix(cli): fast dev reads no .env file itself without an env.ts (PRD-129 review 6)
- fix(cli): a static page reading an unset server key fails fast build (PRD-129 review 5)
- fix(core): .optional() keeps a default set before it (PRD-129 review 4)
- fix(compiler): env check follows namespace imports and refuses re-exports (PRD-129 review 3)
- fix(core): env never prints a Standard Schema message or a thrown error (PRD-129 review 2)
- fix(cli): fast dev never serves a dotfile or dot folder (PRD-129 review 1)
- feat(cli): fast env example, and env.ts in every scaffold (PRD-129)
- feat(compiler): env.ts client boundary, PUBLIC_ keys inlined and server keys refused (PRD-129)
- feat(cli): fast dev and fast start check env.ts before any route loads (PRD-129)
- feat(core): @fast/core/env, defineEnv and the built-in validators (PRD-129)
- Merge pull request #35 from tusharjain3105/feat/prd-49-forms
- docs(prds): PRD-49 done, solution note, roadmaps
- fix(cli): pin the no-JS form post's boundaries in tests (PRD-49 review 5)
- fix(core): a no-JS post's number fields take finite decimals only (PRD-49 review 4)
- fix(core): <Form> runs a user onSubmit first (PRD-49 review 3)
- fix(core): decode a no-JS post against the poster's own render (PRD-49 review 1, 2)
- docs: forms without JavaScript and server functions as form actions (PRD-49)
- feat(core): same form with JavaScript, e2e, blog and templates on <Form> (PRD-49)
- feat(cli): answer a <Form> posted without JavaScript (PRD-49)
- feat(core): <Form of>, field names and action ids for no-JS forms (PRD-49)
- Merge pull request #34 from tusharjain3105/docs/roadmap-features-first
- docs(prds): park PRD-153 after round 1, features first
- Merge pull request #33 from tusharjain3105/feat/prd-153-fixes
- test(cli): pin csp:false ISR/PPR, chunked 413, nonce in content (PRD-153)
- perf(cli): a pattern route's handler request builds no file or page lookups (PRD-153)
- perf(cli): answer a GET or HEAD through one closure, not four (PRD-153)
- perf(core): one AsyncLocalStorage scope for a response's cookie jar and inline sources (PRD-153)
- perf(core): split middleware prefixes once, the pathname once per request (PRD-153)
- perf(core): parse a request's cookies straight into its jar (PRD-153)
- perf(core): span() outside a trace adds no async frame (PRD-153)
- perf(cli): limitBody reads no Transfer-Encoding on a bodyless GET or HEAD (PRD-153)
- perf(cli): build Fast's own JSON and page responses with their headers, Vary included (PRD-153)
- perf(core): seal an ssr page by joining its shell's parts with the nonce, policy made once (PRD-153)
- perf(cli): plan a pattern route's request without per-entry splits or file lookups (PRD-153)
- perf(cli): read a JSON body once for ctx.body, no request clone (PRD-153)
- fix(cli): no nonces on fast start pages with security.csp false (PRD-153)
- Merge pull request #32 from tusharjain3105/feat/prd-153-server-speed
- docs(prds): PRD-153 task 1 passes
- fix(bench): --against review fixes (PRD-153 task 1)
- feat(bench): server --against <rival> [--quick], the Fast/rival ratio check (PRD-153 task 1)
- Merge pull request #31 from tusharjain3105/bench/next-solidstart
- fix(bench): server conformance drops fast start's per-response nonces
- feat(bench): Next.js and SolidStart targets in the server suite
- Merge pull request #30 from tusharjain3105/docs/prd-perf-regression
- docs(prds): PRD-153 Fast's server beats Elysia on every route again
- Merge pull request #29 from tusharjain3105/fix/serial-test-leak
- test(core): drain happy-dom's queued work before useDom() detaches
- test(core): take happy-dom globals off when each DOM test file ends
- test(core): spy on scrollIntoView on Element.prototype in flow steps
- Merge pull request #28 from tusharjain3105/fix/followups-24b
- test(flow): the link token check cannot flake
- perf(core): dev-warning strings leave production client bundles
- Merge pull request #27 from tusharjain3105/docs/prd-sync-audit
- docs(prds): sync audit fixes across PRDs and roadmaps
- docs(cache): warn never to cache per-visitor values
- Merge pull request #26 from tusharjain3105/docs/roadmap-139-143
- docs(prds): PRD-139 and PRD-143 done in the launch roadmap
- Merge pull request #25 from tusharjain3105/fix/bun-fmt-parent-config
- chore: ignore the bun fmt settings reformat in git blame
- style: reformat with bun fmt's own settings
- Merge pull request #24 from tusharjain3105/feat/prd-143-lean-html
- docs(prds): PRD-143 complete, solution note
- fix(cli): PRD-143 review, a page with a CSRF token is never shared
- fix(cli): PRD-143 review, no Brotli work for a static route over budget
- fix(cli): PRD-143 review, bounded and BREACH-safe compression
- feat(core): PRD-143 review, flag a request that issued the CSRF token
- fix(core): PRD-143 review, edit in place only the text node Fast made
- feat(cli): PRD-143 task 2 fast start compresses text responses
- feat(core): PRD-143 task 1 lean hydration state, text updated in place
- chore: ignore the bun fmt reformat in git blame
- chore: format with bun fmt instead of oxfmt
- docs(prds): PRD-139 complete, solution note
- fix(core): jsx and jsxDEV pass components the same children
- fix(core): PRD-139 review, dev-only code leaves production client bundles
- feat(core): PRD-139 task 3, share: false, the dev warning, e2e and docs
- feat(core): PRD-139 task 2, keyed queries share one run per server request
- feat(core): PRD-139 task 1, keyed queries share one request and one result in the browser
- test(bench): ignore the per-response CSP nonce in the fast /ssr shell check
- Merge branch 'fix/hmr-imported-modules'
- fix(cli): HMR picks up edits to imported components
- Merge branch 'feat/rail-connect'
- Merge branch 'feat/prd-140-persisted-state'
- Merge branch 'feat/prd-140-persisted-state' into feat/rail-connect
- docs(rail-connect): bring the spec in line with what shipped
- docs(reactivity): persist's cost per page and writing before the restore
- docs(rail-connect): a guide to the code
- Merge branch 'feat/rail-connect'
- Merge branch 'feat/prd-140-persisted-state'
- Merge branch 'feat/prd-140-persisted-state' into feat/rail-connect
- style(core): format the PRD-140 persist hook and its test
- chore(compiler): drop an unused lint directive in oxc.ts
- Merge branch 'feat/rail-connect'
- Merge branch 'feat/prd-152-compile-binary'
- Merge branch 'feat/prd-140-persisted-state'
- Merge branch 'feat/prd-140-persisted-state' into feat/rail-connect
- perf(core): PRD-140 persist code ships only with apps that use it
- feat(rail-connect): recent searches and a passenger draft that survives a reload (PRD-140)
- Merge branch 'feat/prd-152-compile-binary' into feat/rail-connect
- Merge branch 'feat/prd-140-persisted-state' into feat/rail-connect
- docs(prds): PRD-140 passes, solution note
- docs(reactivity): Persisting sections for state and store (PRD-140)
- test(e2e): persisted state reload, cookie first paint and tabs (PRD-140)
- feat(core): persist option on state() and store() (PRD-140)
- docs(rail-connect): the --compile gap is fixed by PRD-152 (86/86 on the binary)
- fix(cli): PRD-152 the --compile binary starts and runs from anywhere
- docs(prds): PRD-152 compile binary that starts and runs from anywhere
- feat(rail-connect): language-model trip planner over any OpenAI-compatible endpoint
- docs(rail-connect): M7 calls
- fix(rail-connect): M7 review fixes
- test(rail-connect): the whole e2e suite against a production build
- perf(rail-connect): planner connections 10-30x faster, station page 240 KB to 77 KB, indexes for console and clock queries
- test(rail-connect): Tatkal window, late webhook refund, reload mid-payment, paying without JavaScript
- feat(rail-connect): rate limits on the public API, planner, suggestions, PNR and disputes
- test(rail-connect): every guarded server function through the real middleware
- docs(rail-connect): M7 plan
- fix(rail-connect): M6 review fixes
- docs(rail-connect): M6 calls
- fix(rail-connect): typing shows right after a send; console dispute labels; M6 screenshots
- feat(rail-connect): refund approvals, roles, outbox and audit log pages
- feat(rail-connect): live dispute chat for passenger and console
- feat(rail-connect): dispute flow and the passenger's dispute pages
- feat(rail-connect): console bookings and runs, prepare a chart early
- feat(rail-connect): operations console shell, access rules, audit log
- fix(rail-connect): M5 review fixes
- docs(rail-connect): M5 close-out
- feat(rail-connect): book a planned trip with one payment
- feat(rail-connect): trip planner page
- feat(rail-connect): planner ranking and explanations (rules adapter)
- feat(rail-connect): planner: connections and nearby-station transfers
- feat(rail-connect): planner: split the same train at a halt
- fix(rail-connect): M4 review fixes
- docs(rail-connect): M4 close-out
- feat(rail-connect): find a train's running status
- feat(rail-connect): live running status (PPR + SSE)
- feat(rail-connect): running-status simulator
- fix(rail-connect): M3 review fixes
- feat(rail-connect): cancel from the booking page, promotions seen live
- feat(rail-connect): clock flow and chart preparation
- feat(rail-connect): cancellation and the refund flow
- feat(rail-connect): cancellation charges and refunds
- feat(rail-connect): per-passenger places and promotion
- fix(rail-connect): M2 review fixes
- docs(rail-connect): M2 close-out
- feat(rail-connect): public PNR status, IRCTC style
- feat(rail-connect): booking and payment flows with a simulated gateway
- feat(rail-connect): live availability and fares in search
- feat(rail-connect): seat inventory sold per segment
- feat(rail-connect): fare calculator
- feat(rail-connect): sign-in flow, session middleware and account menu
- feat(rail-connect): accounts, sign-in limits, session and notify outbox
- fix(rail-connect): review fixes for station names, midnight halts, import report, LIKE
- docs(rail-connect): M1 close-out
- feat(rail-connect): train, station and about pages, public read API
- feat(rail-connect): search results with URL state
- feat(rail-connect): station picker and home search
- feat(rail-connect): station, train and search queries
- feat(rail-connect): network schema and datameet importer
- feat(rail-connect): rail rules and coach templates
- feat(rail-connect): ui primitives, formatting and app shell
- feat(rail-connect): visual identity and design tokens
- feat(rail-connect): app scaffold, config and e2e harness
- Merge branch 'feat/prd-144': PRD-144 first-paint preferences
- docs(prds): PRD-144 passes, solution note
- fix: preference cache isolation tests, script-missing fallback, cookie and CSS value hardening (PRD-144 review)
- fix: e2e covers a flow page and cached pages under preferences (PRD-144)
- fix: a cached page that reads a preference stays cached (PRD-144)
- Merge main (3855db8) into feat/prd-144
- Merge branch 'feat/prd-143': PRD draft
- Merge branch 'feat/prd-140': PRD draft
- Merge branch 'feat/prd-139': PRD-139 draft
- Merge branch 'feat/prd-49': PRD-49 draft
- Merge branch 'feat/prd-150': PRD-150 flow pages
- docs(prds): PRD-150 task 5 passes, solution note
- fix: starter sign-in settles a throwing check, stale pending tries expire (PRD-150 task 5)
- fix: starter sign-in limits claimed before the check, prune, docs (PRD-150 task 5 re-review)
- fix: starter login per-account limits, secure clears devices, scaffold covers login (PRD-150 task 5 review)
- docs(prds): PRD-150 task 5 review brief
- feat: blog starter login as a flow, flow e2e U1 to U18, docs (PRD-150 task 5)
- docs(prds): PRD-150 task 4 passes, decisions log, task 5 brief
- fix: link code path result on throw, warn on unreadable flow steps (PRD-150 task 4 re-review)
- fix: flow links claimed atomically, origin required in production, step paths only with urls (PRD-150 task 4 review)
- docs(prds): PRD-150 task 4 review brief
- feat: flow email links, step urls, screens and focus (PRD-150 task 4)
- docs(prds): PRD-150 task 4 decisions 14b to 21a
- docs(prds): PRD-150 task 3 passes, decisions log, task 4 brief
- fix: flow form return path, plain-post detection, CSRF order (PRD-150 task 3 review)
- docs(prds): PRD-150 task 3 forms review brief
- feat: flow forms work without JavaScript (PRD-150 task 3)
- docs(prds): PRD-150 decisions 11a to 13a, task 3 forms brief
- docs(prds): PRD-150 task 3 live updates verified, decisions log
- fix: visitor keyed use hides the run id, stream re-check timeout (PRD-150 task 3 re-review)
- fix: flow live stream re-authorizes, missing-run answers, teardown tests (PRD-150 task 3 review)
- docs(prds): PRD-150 task 3 part 1 review brief
- docs(prds): regenerate index
- feat: flow pages update live over SSE, isPending per event (PRD-150 task 3)
- docs(prds): PRD-150 isPending decision, task 3 live-updates brief
- docs(prds): PRD-150 task 2 passes, decisions log
- fix: flow event cookie, probe order, first-run window and handle timing (PRD-150 task 2 review)
- feat: flow pages send events through a typed handle and endpoint (PRD-150 task 2)
- docs(prds): PRD-150 visitor run id stays in the cookie; signed-out user pages render initial
- docs(prds): PRD-150 task 1 passes, decisions log
- fix: flow.use() never caches a run, 5xx render errors stay hidden, dev warns off server nav (PRD-150 task 1 review)
- feat: flow.use() renders a run's real state on the server (PRD-150 task 1)
- docs(prds): PRD-149 design sections adopted by PRD-150 marked approved
- Merge branch 'feat/prd-145': PRD-145 validated input
- docs(prds): PRD-145 complete, solution note
- fix: empty file parts are absent, form docs and the Next.js proxy row (PRD-145 form bodies review)
- feat: route() body schemas take form and text bodies (PRD-145)
- docs(prds): PRD-145 form and text bodies through body schemas
- fix: export ResponseValidationError, verify the Valibot JSON Schema wrap, schema-first docs examples (PRD-145 task 5 review)
- docs: validation page, schema-first server functions and API routes (PRD-145 task 5)
- feat: migrate the blog starter, templates and landing examples to schemas (PRD-145 task 5)
- docs(prds): PRD-145 task 2 passes with rpc response schemas
- fix: only the answering handler's own response check sends declared fields (PRD-145 task 2 nested route failures)
- fix: ambiguous rpc() pairs fail the build check, only an endpoint's own response check sends declared fields (PRD-145 task 2 rpc review)
- feat: rpc(schema, fn, { response }) sends only declared fields (PRD-145 task 2)
- docs(prds): PRD-145 task 4 passes, decisions log
- fix: fast dev re-lists server modules every 30 s of page traffic, listing cache in a tested helper (PRD-145 task 4 dev listing)
- fix: route() needs an input schema to be trusted, request body reads and arguments count as input (PRD-145 task 4 review)
- feat: validation setting, build error and dev overlay for endpoints without schemas (PRD-145 task 4)
- Merge branch 'feat/prd-78': PRD-78 request boundary
- docs(prds): PRD-145 rpc response syntax, open schemas and returned Response decided
- docs(prds): PRD-145 task 3 passes, decisions log
- fix: body guard walks only JSON values, binary bodies and frames pass (PRD-145 task 3 binary bodies)
- fix: body guard covers sockets and Elysia, limits rpc arguments not the envelope (PRD-145 task 3 review)
- feat: body guard refuses prototype keys and over-limit JSON before schemas and handlers (PRD-145 task 3)
- docs(prds): PRD-145 task 2 route decisions logged
- fix: key patterns, unfollowable $refs and cycles fail safe (PRD-145 task 2 review)
- feat: response schemas send only declared fields (PRD-145 task 2)
- docs(prds): PRD-145 task 1 passes, decisions log
- fix: hide validator throws, wait for rpc modules, null-proto query (PRD-145 task 1 review)
- Merge branch 'feat/prd-78' into feat/prd-145
- fix(e2e): csrf spec tells start from dev without a fixed port (PRD-78)
- feat: route() and rpc(schema, fn) check input against Standard Schemas (PRD-145 task 1)
- docs(prds): PRD-78 complete, solution note
- Merge origin/main into feat/prd-78
- Merge pull request #19 from tusharjain3105/feat/prd-151
- fix(flows): PRD-151 PR review fixes
- docs(prds): PRD-151 passes, solution note
- fix(flows): PRD-151 review fixes
- feat(flows): PRD-151 task 4 dev mail catcher, Mail panel and docs
- feat(cli): PRD-151 task 3 fast flows list, show, retry, cancel, send, advance
- feat(studio): PRD-151 task 2 run search, timeline and actions
- feat(studio): PRD-151 task 1 flow graph with live run counts
- docs(prds): PRD-151 review-decisions file
- docs(prds): PRD-149 task 5 passes, solution note
- fix(core): PRD-149 task 5 review fixes for replays, retention and types
- feat(core): testFlow, retention, masking, case studies and flows docs (PRD-149 task 5)
- docs(prds): PRD-149 task 4 passes
- fix(core,cli): PRD-149 task 4 review fixes for pinned versions
- feat(core,cli): flow server API and pinned versions (PRD-149 task 4)
- docs(prds): PRD-149 task 3 passes
- fix(core): flow runner review fixes (PRD-149 task 3)
- feat(core,cli): flow timers, named effects and the runner (PRD-149 task 3)
- docs(prds): PRD-149 named effects, userKey, review-decisions file
- docs(prds): PRD-149 task 2 passes
- fix(core): flow step review fixes (PRD-149 task 2)
- docs(prds): regenerate index
- feat(core): the flow step, one rev-checked commit per event (PRD-149 task 2)
- docs(prds): PRD-149 task 1 passes
- docs(prds): PRD-149 runs pinned to the flow version they started on
- feat(core): flow definitions, store and runs (PRD-149 task 1)
- docs(prds): PRD-149 flows engine approved with run ids; PRD-150 flow pages and PRD-151 Studio and CLI; launch roadmap
- docs(prds): PRD-149 link the API options comparison
- docs(prds): PRD-149 option renamed to per, flows on static, ISR and PPR pages
- docs(prds): PRD-149 keep U rows in order
- docs(prds): PRD-149 first-render state and slow-network behaviour
- docs(prds): PRD-149 U10 speed and U12 links in detail, case-study changes C1-C10
- docs(prds): PRD-149 flows draft for review: problem, developer and user experience, engine, questions
- docs(prds): PRD-145 validated input, PRD-146 rate limit and client IP, PRD-147 server hygiene, PRD-148 sanitizeHtml
- feat: bodyless PUT, PATCH and DELETE skip CSRF; a 405 comes before it (PRD-78, 1b 2b)
- fix(compiler): isSearchParamHrefCallee takes two arguments (PRD-144)
- Merge branch 'fix/bench-shell-conformance': Fast back in the server bench, targeted-run flags, WebSocket scenarios
- Merge branch 'feat/prd-138-e2e-ports': e2e ports per checkout (PRD-138)
- test: tampered preference cookies leave no trace in the document (PRD-144)
- docs(prds): PRD-78 bodyless methods and 405 before CSRF
- fix: apply's check refuses computed keys and the listed names, worded as a guard (PRD-144)
- fix(compiler): .applied is reactive only on a preference (PRD-144)
- fix: a preference pattern's m flag cannot pass one line for the whole value (PRD-144)
- style: format preferences/server.ts (PRD-144)
- feat(landing-v2): theme as a Fast preference, static again (PRD-144 task 3)
- refactor: keep preference()'s server side out of browser bundles (PRD-144)
- test(e2e-prod): the 405 check sends a JSON PUT under the CSRF check (PRD-78)
- fix(apps): bodyless posts send a JSON body under the CSRF check (PRD-78)
- docs: the Preferences page (PRD-144 task 3)
- feat: CSRF checks every unsafe method and untyped body; dev cookie, adapter binding, route opt-out (PRD-78)
- test: first-frame preferences e2e in every render mode, dev and start (PRD-144 task 3)
- feat: preference(name).applied and the FR4 size budget test (PRD-144)
- docs(prds): PRD-144 .applied and per-preference size budget
- fix: preference names, deleted cookies, shared targets, CSS values, slow patterns (PRD-144)
- fix: one stored-number rule for the server and the head script (PRD-144)
- fix: close holes in apply's self-containment check (PRD-144)
- fix: ssr <html> tag from cookies is spliced, not String.replace (PRD-144)
- fix(cli): ctx.body parses JSON only under a JSON Content-Type (PRD-78)
- feat(core): cookies.set() and delete() default to Path=/ (PRD-78, decision 4a)
- feat: preference(name), typed from fast.config.ts (PRD-144 task 2)
- docs(prds): PRD-78 follow-up decisions 1b 2a 3a 4a 5a
- feat: first-paint preferences in fast.config.ts (PRD-144 task 1)
- feat: CSRF tokens for form posts (PRD-78 task 4)
- feat: cookies set while answering reach the response; handlers read their own body (PRD-78 task 3)
- fix(bench): ws-broadcast counts a lost own copy, conformance resends until the room is joined
- docs(prds): PRD-144 first-paint preferences
- fix: body cap refuses malformed Content-Length; cookie defaults survive undefined (PRD-78)
- feat(bench): ws-echo and ws-broadcast WebSocket scenarios in the server suite
- fix(landing-v2): light by default, theme from a cookie so the first paint is right
- docs(prds): PRD-78 CSRF by __Host- cookie, cookies reach the response
- feat(core): cookies default to HttpOnly, SameSite=Lax, Secure in production (PRD-78 task 3)
- feat: fast start hides unexpected errors behind a request id (PRD-78 task 2)
- docs(prds): PRD-142 done, solution note
- fix(landing-v2): claims match docs and sources
- test(landing-v2): run it in test:e2e, the SSR golden and the route scan
- feat(landing-v2): landing page v2 with a live fine-grained demo (PRD-142)
- docs(prds): PRD-142 landing page v2
- docs(prds): PRD-141 on the launch roadmap
- docs(prds): PRD-141 done, solution note
- docs: cleanup on unmount (PRD-141)
- test: cleanup on unmount leaves nothing behind, in units and e2e (PRD-141 task 3)
- feat(core): query().dispose() (PRD-141 task 3)
- docs(prds): PRD-141 task 2 passes
- feat(core): hydrated content gets the same cleanup scopes (PRD-141 task 2)
- docs(prds): PRD-141 task 1 passes; scope list as built
- fix(core): a query disposed mid-flight restores its last settled error (PRD-141 task 1)
- fix(core): disposed work never runs again; bind and onMount join their scope (PRD-141 task 1)
- feat(core): reactive work made while rendering is disposed with its branch, row or page (PRD-141 task 1)
- docs(prds): PRD-141 reactive work cleaned up on unmount, query().dispose()
- feat: security.bodyLimit refuses oversized bodies before buffering (PRD-78 task 1)
- docs(prds): PRD-78 test without PRD-49, typed keys
- docs(prds): PRD-143 HTML sent once and compressed
- docs(prds): PRD-77 done, solution note
- chore(create-fast): commented security example (PRD-77)
- docs: security headers and CSP (PRD-77)
- test(apps): website and blog starter run under the default CSP (PRD-77 task 5)
- fix(core): an absent handler prop writes no inline handler (PRD-77 task 5)
- test(e2e): CSP sweep across render modes (PRD-77 task 5)
- docs(prds): PRD-77 task 4 passes
- fix(cli): CSP report endpoint refuses cross-site posts; tests pin production (PRD-77 task 4)
- feat(cli): CSP violations visible in fast dev (PRD-77 task 4)
- docs(prds): PRD-77 task 3 passes
- fix(core): attribute name check on the client, cached, typed test (PRD-77 task 3)
- fix(core): SSR refuses invalid attribute names; script trust checks every src spelling (PRD-77 task 3)
- docs(prds): PRD-77 browser-created scripts documented as a strict-dynamic limit
- fix: trust a JSX script src as it renders, never by reading HTML (PRD-77 task 3)
- fix: app scripts under strict-dynamic, reportTo and preload checks, own-CSP warning (PRD-77 task 3)
- docs(prds): PRD-77 app scripts under strict-dynamic, delivery wraps the handler, hotfix logged
- feat: security headers and a typed security config (PRD-77 task 3)
- docs(prds): PRD-77 task 2 passes
- fix: external scripts trusted under strict-dynamic; startup hashes for prebuilt pages (PRD-77 task 2)
- feat: nonces and hashes for every inline block Fast emits (PRD-77 task 2)
- docs(prds): PRD-77 task 1 passes
- docs(prds): PRD-77 style attributes, report-only, fully typed security config
- feat(bench): --routes, --connections, --duration and --no-batteries for targeted server runs
- docs(prds): PRD-87 done, solution note
- fix(core): onMount fires only in the document; Switch unmount tests (PRD-87 task 2)
- fix(core): Show keeps onMount outside For; Switch and mountApp mount what they insert (PRD-87 task 2)
- fix(core): For fires onUnmount and onMount once per row (PRD-87 task 2)
- fix(bench): server suite's expected shell matches fast start again
- docs(prds): PRD-139 depends on PRD-141
- docs(prds): PRD-49 approved, wired after PRD-78
- docs(prds): PRD-49 draft, form progressive enhancement
- docs(prds): PRD-138 solution note, all tasks pass
- docs(e2e): name per-checkout ports, offset and reuse overrides in CLAUDE.md
- docs(prds): PRD-140 persisted state() and store()
- docs(prds): PRD-138 tasks 1 and 2 pass
- test(e2e): fix guard test typing, cover guard skips and the start config
- docs(prds): PRD-139 queries with the same key share one request and result
- test(e2e): every Playwright config uses per-checkout ports and fails fast on a busy one
- feat(e2e): per-checkout port helper for Playwright configs
- docs(prds): PRD-138 decisions approved
- fix(core): overlapping server renders no longer share hydration ids, state or PPR mode
- Merge pull request #18 from tusharjain3105/docs/prd-138-e2e-ports
- docs(prds): PRD-138 e2e ports per checkout (draft), added to the launch roadmap
- Merge pull request #17 from tusharjain3105/docs/prd-136-approve-default-error
- docs(prds): PRD-136 default-with-is/when error approved
- test: deterministic searchParam debounce outlet test; drizzle scan skips temp folders
- docs(prds): PRD-137 done, solution note
- test(core): batch flush throw recovery and cascade-end delivery; url.ts comment (PRD-137)
- fix(core): batch() settles every signal before notifying (PRD-137)
- docs(prds): PRD-137 approach approved
- docs(prds): PRD-135 done, solution note; PRD-137 batch() settles first
- fix: searchParam href exception only for calls; same-hash click clears its target (PRD-135)
- docs(routing): searchParam navigation, hash links, range inputs and store cleanup (PRD-135)
- fix(core): a link navigation writes the waiting searchParam first; range inputs write at once (PRD-135)
- docs(prds): PRD-135 navigation writes the waiting value first; range inputs write at once
- docs(routing): searchParam links and connecting a store (PRD-135 task 3)
- feat(core): searchParam href builders for typed links (PRD-135 task 3)
- docs(routing): searchParam throttle and debounce text and options (PRD-135 task 2)
- feat(core): searchParam updates readers at once and throttles the URL (PRD-135 task 2)
- docs(prds): PRD-135 task 1 passes; int rounding and store recipe decisions
- fix(core): searchParam int and float never write unreadable numbers (PRD-135 task 1)
- fix(core): searchParam schema probe ignores sync throws, int rounds writes (PRD-135 task 1)
- fix(core): searchParam parser review fixes (PRD-135 task 1)
- feat(core): searchParam built-in parsers (PRD-135 task 1)
- docs(prds): PRD-135 searchParam() parity with nuqs: parsers, throttled URL, typed links
- Merge pull request #16 from tusharjain3105/feat/prd-136-switch-on-is
- Merge main into feat/prd-136-switch-on-is
- docs(prds): PRD-136 done, solution note, feature sheet row
- test(e2e): wait for hydration before clicking in the switch-on spec, cover on={status.value} (PRD-136)
- fix(core): Match props are a union, default stands alone, review tests and docs (PRD-136)
- feat(core): Switch on and Match is hydrate like when, with docs and an e2e fixture (PRD-136)
- feat(core): Match default and dev-time errors for mixed Switch forms (PRD-136)
- feat(core): Switch on and Match is compare one value against many cases (PRD-136)
- docs(prds): PRD-136 Switch on/is approved, FEATURES.tsv feature sheet
- fix(e2e): commit the PRD-131 icons fixture routes (cherry-pick of 588b438)
- docs(prds): PRD-133 done, roadmap updated
- docs(prds): PRD-133 review rework and bench in the solution note
- fix(core): a server read of url counts as reactive, as in the browser (PRD-133 review)
- perf(core): links stay static; one pass marks the active link (PRD-133 review)
- docs(prds): PRD-133 and PRD-134 pass, solution notes, index
- docs: active links, aria-current and activeClass; website off data-active (PRD-133)
- test(e2e): the user's data-[active=true] pattern, aria-current and activeClass (PRD-133)
- feat(core): data-* is never reserved; active links get aria-current and activeClass (PRD-133)
- docs(prds): PRD-134 done, roadmap updated
- docs(prds): PRD-134 passes, solution note
- feat(core): pages and layouts may return strings, numbers, nothing or arrays (PRD-134)
- docs(prds): log icons tsconfig include follow-up
- docs(prds): PRD-132 done, roadmap updated
- docs(prds): PRD-132 review fixes in the solution note
- fix(core): searchParam() review fixes (PRD-132)
- chore: track icons/ folders despite the macOS global Icon? ignore rule
- docs(prds): PRD-132 tasks pass, solution note, index
- docs(routing): search params page; the navigation tab bar uses searchParam() (PRD-132)
- feat(core): bind: debounces only typing into a searchParam(); e2e for PRD-132
- feat(core): searchParam(), query-string state that writes without navigating (PRD-132)
- fix(e2e): commit the PRD-131 icons fixture routes
- docs(prds): PRD-133 data-* and active links, PRD-134 page return values
- docs(prds): PRD-131 done, roadmap updated
- fix(compiler): allowlist SVG sanitizer, located code point errors, live icon types (PRD-131 review)
- docs(prds): PRD-131 tasks pass, solution note, index
- refactor(compiler): icon import errors narrow without non-null assertions (PRD-131)
- feat: ?component SVG imports, Lucide in create-fast's UI option, icons docs (PRD-131 task 3)
- feat: .fast/icons.d.ts and the icons block of fast.config.ts (PRD-131 task 2)
- feat: ~icons/ imports compile to inline SVG components (PRD-131 task 1)
- docs(prds): PRD-132 searchParam() query-string state
- docs(prds): PRD-126 tasks pass, solution note, index and roadmap
- feat: create-fast, starters and the website ship a typed fast.config.ts; config docs (PRD-126 task 5)
- feat(cli): html lang and the viewport meta in every shell (PRD-126 task 3)
- feat(cli): one fast.config.ts validator and fast config (PRD-126 tasks 2 and 4)
- feat(core): FastConfig and defineConfig in @fast/core/config (PRD-126 task 1)
- docs(prds): PRD-131 icons from Iconify sets with IntelliSense
- docs(claude): test names use a colon, no em dashes
- test: no em dashes in test names
- docs(prds): PRD-125 done; production-defaults track approved and ordered
- docs(prds): PRD-125 tasks 3 to 5 pass, solution note
- docs: page titles in the docs, PRODUCT.md, starters and website (PRD-125 task 5)
- fix(compiler): adding to a @fast/core import that ends in a trailing comma
- feat(core): client navigation sets document.title in every mode (PRD-125 task 4)
- feat(cli): PRD-125 title review gaps and PM decisions
- test(cli): deflake watchFastUpdates stop() test
- feat(cli): SSR and nav partials send the resolved page title (PRD-125 task 3)
- docs(prds): PRD-125 task 2 passes
- docs(prds): promote PRD-77 and PRD-78 from the security roadmap; fold error hooks into PRD-70
- feat(cli): config title and titleTemplate in the document shell (PRD-125 task 2)
- docs(prds): PRD-126 to 130 production defaults for new apps
- docs(prds): PRD-125 layout template wraps its own title (user: option A)
- docs(prds): PRD-125 task 1 passes
- docs(prds): PRD-125 page titles, approved
- feat(core): title resolver with layout templates and TitleContext types (PRD-125 task 1)
- docs(prds): PRD-124 done, roadmap updated
- feat(core): snapshot(fn) reads without tracking, the off switch for aliases (PRD-124)
- fix(compiler): aliases only in components that return markup; one binding, one meaning (PRD-124)
- feat(compiler): a const taken from a store stays reactive (PRD-124)
- docs(prds): PRD-123 done, roadmap updated
- docs(reactivity): state() options literal and readonly compute notes (PRD-123)
- feat(core): state() values are typed read-only (PRD-123)
- docs(prds): PRD-124 function named snapshot() (user)
- docs(prds): PRD-124 off switch is a peek() function (user)
- docs(prds): PRD-122 done, roadmap updated
- fix(cli): close fast dev's file watchers on exit (PRD-122)
- feat(cli): fast dev says when Fast itself changed (PRD-122)
- docs(prds): PRD-123 state() values are read-only (user: option b)
- docs(prds): PRD-122 to 124 stale dev notice, deep state, reactive aliases
- docs(prds): PRD-121 done, roadmap updated
- feat(core): LayoutProps types a layout's children (PRD-121)
- docs(prds): PRD-120 done, roadmap updated
- fix: class is a typed JSX attribute, joined with className (PRD-120)
- docs(prds): PRD-121 LayoutProps types a layout's children
- docs(prds): PRD-120 class is a typed JSX attribute
- docs(prds): PRD-119 done, roadmap updated
- fix: stack-frame parser skips eval frames instead of swallowing them (PRD-119)
- fix: dev warnings keep route-group folders in file paths (PRD-119)
- docs(prds): PRD-118 done: swapped hydration branches render their children
- fix: a swapped-in Outlet reuses boot loader data and skips an unmounted page (PRD-118)
- fix: a branch swapped in at hydration renders its children (PRD-118)
- docs(prds): PRD-118 swapped hydration branches render their children
- docs(prds): PRD-117 done: state and store are constants on the server
- fix: url outside a request scope never shows another request's URL
- fix: close PRD-117 review gaps in server state
- docs: server state is constant, reactivity is the browser's (PRD-117)
- feat: state and store are constants on the server (PRD-117)
- docs(prds): roadmap and index match PRD-117's constant-state model
- docs(prds): PRD-117 state and store are constants on the server
- docs(prds): roadmap records the server state bugs the guide found
- docs: server and shared state, verified against dev and start
- test: pin where server state lives in fast dev and fast start
- docs(prds): PRD-116 done: dev warns on shared state written during a server render
- fix: keep shebangs first and name the app frame in the shared-state warning (PRD-116)
- docs: server and shared state, linked from state and store (PRD-116)
- feat: fast dev warns when a server render writes module-level state (PRD-116)
- docs(prds): PRD-116 warn on module-level state written during a server render
- docs(prds): PRD-115 done: route groups
- feat: route groups, a (name) folder adds no URL segment (PRD-115)
- docs(prds): PRD-115 route groups
- docs(prds): PRD-114 done: optional-chain reads and signal truthiness are reactive
- fix: _unwrapImported unwraps only branded state() and compute() (PRD-114)
- fix: optional-chain reads and signal truthiness are reactive (PRD-114)
- docs(prds): PRD-114 optional-chain reads and signal truthiness are reactive
- docs(prds): PRD-113 done: imported reads that are not reactive stay plain
- fix: imported reads that are not reactive stay plain values (PRD-113)
- docs(prds): PRD-113 imported reads that are not reactive stay plain values
- docs(prds): PRD-112 done: bind: and reads on imported reactive values
- fix: imported reads are reactive; bind: writes only store members (PRD-112)
- fix: bind: works on imported reactive values; compile errors are never served (PRD-112)
- docs(prds): PRD-112 bind: on imported reactive values, no untransformed fallback
- docs(prds): PRD-111 done: fast start hydrates SSR pages
- fix(cli): fast start hydrates SSR pages and intercepts links (PRD-111)
- docs(prds): PRD-110 done: nested layouts render
- docs(routing): layouts render their page through children (PRD-110)
- feat: nested layouts render and persist across client navigation (PRD-110)
- docs(prds): PRD-110 nested layouts render, PRD-111 fast start hydrates SSR pages
- docs(prds): PRD-103 done: static, ISR and PPR pages hydrate
- feat: static, ISR and PPR pages hydrate; export const hydrate = false opts out (PRD-103)
- docs(prds): PRD-68 task 1 done: Fast faster than Elysia on every route
- Merge PRD-68 round 4: plain context for proven handlers, faster POST and JSON, HEAD fix
- fix(cli): contextReads sees this params and JSX tags; Allow lists HEAD with GET
- perf(cli): plain handler context and shared JSON headers; HEAD runs GET
- Merge PRD-68 round 3: constant routes and pre-rendered pages served natively, nav URLs
- fix(cli): constant routes only for fresh values; navigation URLs read only (PRD-68)
- test(cli): a cors() middleware keeps a constant route dynamic (PRD-68)
- perf(cli): constant handlers and pre-rendered pages served natively (PRD-68)
- docs(prds): PRD-107 done
- Merge PRD-107: cors() and compose(); batteries bench apps
- fix(core): cors() re-review fixes (PRD-107)
- fix(core): cors() and compose() review fixes (PRD-107)
- feat(core): cors() and compose() for cross-origin requests (PRD-107)
- feat(bench): batteries scenario for the server suite
- docs(prds): PRD-106 done
- Merge PRD-106: public/ folder, served from memory in fast start
- fix(cli): public/ review fixes (PRD-106)
- perf(cli): fast start holds small public files in memory (PRD-106)
- feat(cli): a public/ folder served at the site root (PRD-106)
- docs(prds): PRD-108 done
- Merge PRD-108: remove Drizzle; createDb is Fast's database layer
- docs(prds): PRD-109 done; PRD-106, 107, 108 written; PRD-68 progress; roadmap follow-ups
- Merge PRD-109: Route type, generated route check, near-miss export warning
- fix(auth): one shared, loud auth migration (PRD-108 review)
- fix(cli): PRD-109 review: near-miss files, fewer false positives, wider drift test
- feat(core): a Route type listing every route export (PRD-109)
- feat: remove Drizzle from Fast (PRD-108)
- Merge PRD-68 round 2: SSR pages skip the general pipeline, per-method routes, inline renderers, pinned fill origin
- fix(start): a cache fill defaults to the server's own origin, port included
- perf(start): Bun dispatches on the method, renderers test common values inline
- perf(start): server-rendered pages answer without the general pipeline
- Merge PRD-68 stream A: fast start plans routes at startup, Bun router, sync fast path
- fix(start): a cache fill records request fields it cannot vouch for
- perf(cli): fast start plans routes at startup and serves them through Bun's router
- Merge PRD-68 stream B: SSR compile target, single-pass escaping, one request scope
- test(ssr): a cache fill records reads instead of reusing the page scope
- fix(ssr): one scope on real requests, visible fallbacks, standalone compiler
- fix(ssr): review of the SSR compile target
- perf(ssr): SSR compile target, single-pass escaping, one request scope
- Merge PRD-105 follow-ups: more reads tracked, no cost on untracked renders
- fix(render): count refused writes as reads, and list each read once
- fix(render): request-read follow-ups, and no cost on untracked renders
- docs(prds): PRD-105 done
- Merge PRD-105: cached pages are correct
- docs(prds): PRD-68 plan to beat Elysia, measurements; caching decisions; PRD-105 review decisions
- fix(render): watch the whole cache fill for request reads (PRD-105 review 2)
- fix(render): never share a per-user cache fill (PRD-105 review)
- fix(render): cached pages are correct (PRD-105)
- docs(prds): PRD-105 cached pages are correct, rendering and caching direction
- docs(prds): PRD-104 done
- Merge PRD-104: fast start and fast build render with the Fast compiler
- fix(cli): fast build pre-renders static pages with the Fast compiler
- Merge PRD-95 task 2: ErrorBoundary catches compute and effect errors after mount
- fix(cli): fast start renders with the Fast compiler
- Merge PPR e2e: shell, holes per request; interactivity and prod shell tracked as fixme
- test(e2e): PPR page with one Dynamic hole, in dev and the built app
- fix(core): keep what a compute shows on mount owned, and guard subscribers singly
- docs(prds): PRD-104 fast start renders with the Fast compiler
- docs(prds): PRD-103 static, ISR and PPR pages are interactive
- docs(prds): PRD-101 done
- Merge PRD-101: Dynamic builds its children only for the per-request render
- fix(compiler): thunk Dynamic children so the PPR shell never builds them
- docs(prds): PRD-101 Dynamic children per request, PRD-102 async components design
- fix(core): ErrorBoundary retires hidden content and keeps its owner in its subtree
- docs(prds): log the Page export docs mismatch
- Merge changelogs: a detailed section per release, release tool keeps the format
- fix(routes): hint at a leftover ws.ts, and find Unreleased anywhere
- docs(changelog): a detailed section per release, and Unreleased
- fix(release): release the curated Unreleased section, keep the preamble on top
- feat(core): ErrorBoundary catches compute and effect errors after mount
- docs(prds): PRD-100 @fast/auth on Fast's server; PRD-98 waits for it
- docs(prds): PRD-99 done
- Merge PRD-99: imports used only as types never reach the browser
- fix(cli): drop type-only imports from browser modules in dev
- docs(prds): PRD-97 done
- Merge PRD-97: routes/ replaces pages/, routesDir moves it
- fix(cli): routesDir review follow-ups
- refactor: move every pages/ directory to routes/
- feat(cli): routes/ is the route directory, routesDir moves it
- Merge tooling: tsc-tracked follows the root tsconfig include, unique temp file
- docs(prds): PRD-88 prove publish() end to end, encode through send schema
- fix(tooling): derive tsc-tracked file set from tsconfig include
- docs(prds): PRD-88 schema-free socket message types (user report)
- Merge tooling fix: tsc checks only tracked files
- fix(tooling): tsc checks only tracked files
- docs(prds): PRD-99 type-only imports never reach the browser
- docs(prds): PRD-96 done, loose ends
- Merge test fix: pin happy-dom MutationObserver callbacks in hash-scroll tests
- Merge PRD-96: event handlers know their element, delegated events bubble
- test(core): pin happy-dom MutationObserver callbacks in hash-scroll tests
- fix(core): delegated dispatch survives throwing handlers, hydrates onDebouncedClick
- docs(prds): PRD-98 create-fast auth option uses @fast/auth
- docs(prds): PRD-93 done, PRD-95 task 1 done, PRD-42 task 1 done, loose ends
- Merge docs sidebar: focus after a pick keeps the hash jump, click-scroll tested
- test(website): measure the docs click-scroll only after focus lands
- Merge PRD-95 task 1: JSX ErrorBoundary catches build throws, hydration follows the server
- fix(website): keep focus on the docs section toggle after a hash jump
- fix(core): delegated events bubble through every matching handler
- Merge PRD-93: hash links scroll to their target
- fix(compiler): keep ErrorBoundary fallbacks and function children as written, align hydration
- feat(core): event handlers know their element
- fix(core): hash links to a loading page are not left to the browser
- docs(prds): PRD-97 routes/ replaces pages/
- docs(prds): PRD-96 event handlers know their element, delegated events bubble
- fix(compiler): thunk ErrorBoundary children and fallback so JSX throws are caught
- docs(prds): PRD-95 ErrorBoundary catches errors from its subtree
- fix(core): user input while a page loads cancels its hash scroll
- fix(core): hash scroll waits for the new page to be in the DOM
- Merge PRD-42 task 1: docs sidebar follows the hash and scrolling, readable in light mode
- fix(website): docs sidebar focus, end-of-page section, broader tests
- fix(website): docs sidebar follows hash and scroll, readable headings, mobile layout
- fix(core): hash links scroll to their target
- docs(prds): commit the PRD-79, 86 and 87 solution notes the index already lists
- docs(prds): PRD-79 tasks 1-3 done with baseline numbers
- Merge PRD-79 tasks 1-3: bench harness, self, client and server suites
- docs(prds): PRD-93 hash links, PRD-94 For touches only changes, docs drift, sidebar report
- Merge tooling fix: lint and format check only tracked files
- fix(tooling): lint and format check only tracked files
- docs(prds): regenerate INDEX
- feat(bench): server suite drives 50 and 200 connections, 1000 opt-in
- feat(bench): client and server suites with a load guard (PRD-79 task 3)
- fix(bench): print drift and environment mismatches, lint bench
- fix(bench): self suite measures fast build, baselines stay like for like
- feat(bench): self suite with five scenarios and a regression fixture (PRD-79 task 2)
- fix(bench): compare per scenario, and reject unknown suites first
- feat(bench): one harness behind bun run bench (PRD-79 task 1)
- docs(prds): PRD-86 done, PRD-40 search fix merged, roadmap current
- Merge PRD-86: a compute shown in two places updates in both
- fix(core): bring the wide compute flush within 1.2x of base
- Merge PRD-40 search modal fix: opens, closes and navigates by keyboard
- fix(website): search modal opens, closes and navigates by keyboard
- docs(prds): PRD-87 task 1 done, record delegated PM decisions
- docs(prds): one roadmap with Now and next, PRD-90 to 92, PRD-84 done
- fix(core): one compute subscription per callback, as before
- fix(core): keep the compute subscriber flush monomorphic
- Merge PRD-87 task 1: onMount fires after hydration and nav partials
- fix(prd-74): server-nav and middleware-covered pages refetch on a query-only change
- fix(core): fire onMount when a failed server nav falls back to the client
- Merge PRD-84 task 3: For hydrates whole server rows by boundary
- docs(prds): PRD-74 review answers, PRD-88 route types and lazy context, PRD-89 prerendered and query loaders
- Merge main into feat/export-routes
- fix(core): a key For cannot encode no longer fails the render
- fix(core): fire onMount after hydration and nav partials
- fix(core): a compute shown in two places updates in both
- docs(core): an unkeyed For matches rows by index
- fix(core): For checks every keyed server row by its boundary key
- docs(prds): PRD-87 lifecycle hooks after hydration and for For rows
- fix(core): scope For adoption to the hydration root, rebuild stale rows
- fix(core): For hydrates whole server rows by boundary
- docs(prds): PRD-84 tasks 1-2 done, row markers for For, PRD-86
- Merge PRD-84 task 1: SSR evaluates each reactive child once
- docs(prd-74): locals, export snippet, error() and ctx.url, solution note, task 4 steps
- fix(prd-74): final review wave, params parity, catch-all folders, remounts, caching, loader types, wrapped sockets
- feat(prd-74): page and route are ordinary names
- fix(prd-74): a server-nav loader route's refused partial loads in full
- docs(prds): PRD-85 linear hydration, PRD-84 For leftover rows
- Merge: create-fast git init runs isolated from hook GIT_* env
- fix(prd-74): loader review round 1, error(status), url on every context
- fix(core): evaluate each reactive child once during server rendering
- fix(create-fast): git init the new app, not the repo of an enclosing git hook
- fix(studio): Speed follows a page's local imports before suggesting a faster mode
- fix(cli): dev, build and start work when run from outside the app
- docs(prds): PRD-69 task 2 done, PRD-84 SSR single evaluation
- Merge PRD-69 task 2: apps/blog drafts private
- feat(prd-74): loader export, per-request route data
- docs(prd): regenerate INDEX.md after the rebase onto main
- fix(blog): /drafts renders no drafts on the server
- docs(prds): apply sync decisions, rewrite website PRDs 40-44
- chore(prd): renumber the Studio 2 PRDs 63-65 to 81-83
- feat(studio): full request and response details in Requests (PRD-65)
- feat(studio): call as, dry run, typed forms, save as test, apply (PRD-64)
- fix(prd-74): a throwing socket callback drops its connection with 1011
- feat(studio): Studio 2 shell, Requests, Speed and Playground (PRD-63 tasks 2-5)
- fix(core): h() creates SVG elements in the SVG namespace
- feat(studio): request traces for Studio 2 (PRD-63 task 1)
- Merge branch 'fix/user-test-findings'
- fix(blog): drafts by slug are 404 except to their author
- docs(prds): approve PRD-54 (core db layer stays) and PRD-80, wire both into the roadmaps
- feat(prd-74): socket export replaces ws.ts
- chore: remove the blog, playground and riffline apps
- docs(prds): draft PRD-54 one database layer and PRD-80 fresh data after a change
- docs(prds): PRD-79 benchmarks against existing frameworks
- docs(state): where a state is created decides whether it survives navigation
- fix(starters): likes reach the home list, and the secret error says where it goes
- fix(cli): built apps serve their client code from any build directory, and render a page beside route.ts
- fix(prd-74): serve named catch-alls through the Elysia adapter
- chore(skills): pm runs a fresh reviewer against the PRD after each task
- feat(prd-74): path override and a generated route map
- fix(prd-74): read navigation through as const, satisfies and parens
- feat(prd-74): build the route table by parsing exports
- docs(prd-74): implementation plan
- docs(prds): sync audit bookkeeping
- chore(skills): add pm skill, replace /pickup
- docs(prds): nothing is forced; approve PRD-70 and PRD-74 decisions
- docs(prds): PRD-70 matrix wording
- docs(prds): plan gRPC, mTLS and encrypted payloads as PRD-76
- docs(prds): plan Express middleware support as PRD-75
- docs(prds): PRD-70 built-in request id, timeline and metrics
- docs(prds): PRD-70 crash proof with no setup, optional onError
- docs(prds): answer Ctx, type safety and websocket review questions in PRD-70 and 74
- docs(prds): fold review comments into PRD-70
- docs(prds): PRD-74 routes from exports; align 68, 69, 70
- docs(prd): the runbook tests v0.2.2, the blog template and the 0.x renumbering
- docs(prds): PRD-70 server style and parity plan vs Express and Elysia
- test(prd-69): pin per-request SSR of article pages

</details>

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
