# Roadmap: the public beta

What stands between Fast today and a stranger running one command, getting a working app, and
trusting it. This roadmap orders work that the other three roadmaps already specify; it specifies
little new itself.

## Scope decisions taken before writing this

1. **Launch means a public beta.** Published to npm as `0.x`, website live, announced to early
   adopters, with an honest gap list. Not a 1.0, and not a private alpha.
2. **The name is researched first.** Nothing is published, registered or announced until the name
   and npm scope are settled. Every later phase writes the name into something permanent.
3. **Security by default ships before launch.** Strict CSP, the request boundary and production
   preflight are launch blockers, and strict CSP by default is a launch headline, not a footnote.
4. **Everything else on the gap list ships after launch**, in the open, against the published list.

## Now and next

**Owner:** one PM session keeps this section current after every merge, new PRD or handover.
Other sessions report to it rather than editing this file. Last updated 2026-11-06.

### In flight

| Work | Where | State | Finishes with |
|---|---|---|---|
| PRD-79 tasks 1 to 3: bench harness, `self`, `client`, `server` suites | merged `9f44d6a` | Done, baseline numbers in its solution note | Tasks 4 and 5 later |
| PRD-86: a compute shown in two places updates in both | merged `59054dc` | Done: unit 2222, e2e 102 + 15 + 18 + 21 + 8 | |
| PRD-87 task 1: `onMount` after hydration | merged `73bff86` | Done: unit 2210, e2e 102 + 15 + 18 + 21 | Task 2 queued |
| PRD-40 search modal fix | merged `c449e14` | Done: 8 of 8 | Follow-ups in PRD-40 task 4 |
| PRD-85: Studio Live canvas and mini studio | branch `feat/prd-85-live-canvas` | Done 2026-11-22: all five tasks pass, re-baselined onto `fast studio` | Merge to main |
| PRD-54: one database layer, `fast db:new` | branch `feat/prd-54-db-new` | Done 2026-12-04: all four tasks pass; verify:scaffold add-a-column round trip | |
| PRD-153: server speed against Elysia | branch `feat/prd-153-finish` | Done 2026-12-04: pattern params from Bun's match, `bench:guard` CPU budget; cheaper than Elysia with equal security on every bare route, plain-Elysia parity on json and params not reached (accepted) | |

### Next, in order

00. PRD-153 parked 2026-11-06 (user: features first, then resync for performance). Done: `bench server --against elysia` (PR #32) and round 1 of fixes (PR #33): Fast/Elysia now 0.88 to 1.08 on bare routes, 0.72 to 0.83 on batteries; the csp-off nonce bug is fixed. Left: middleware dispatch (about 5 us per request, every batteries loss) and the per-request server context. Resumes with PRD-91, 94, 90 and 92 in the performance resync.
0. PRD-104 fast start renders with the Fast compiler (done).
1. PRD-103 done (merged `44a1a15`, 2026-10-15). PRD-110 nested layouts and PRD-111 `fast start` hydrates SSR pages done
   (2026-10-15). PRD-112 `bind:` and reads on imported stores done (2026-10-16). PRD-113 imported reads stay plain done (2026-10-16). Then, from the user's
   `apps/sample` auth UI: PRD-114 optional-chain reads reactive (done 2026-10-17), PRD-115 route groups `(name)` (done 2026-10-17), PRD-116
   dev warning for module-level state written during a server render (done 2026-10-17). Server-state guide rewritten with tests (2026-10-17, `c129ee2`); it found four
   framework bugs. PRD-117 done (2026-10-17): on the server `state`/`store` are constants and writes are
   ignored; reactivity is browser-only. Seven open questions in its solution note.
   PRD-118 done (2026-10-17): a branch swapped in at hydration renders its children. PRD-119 done (2026-10-18): dev warnings keep route-group folders in paths. PRD-120 done (2026-10-18): `class` is typed and joins with `className`. PRD-121 done (2026-10-18): `LayoutProps` types a layout's children. PRD-122 done (2026-10-18): `fast dev` says when Fast itself changed. PRD-123 done (2026-10-18): `state()` values are typed read-only; mutate with `store()`. PRD-124 done (2026-10-18): a `const` from a store stays reactive; `snapshot(fn)` reads without tracking. PRD-125 done (2026-10-18): page titles in served HTML and client navigation, layout `titleTemplate`. Em dash sweep of test names done (2026-10-18). Next the production-defaults track (user approved 2026-10-18), in order: PRD-126 typed config (done 2026-10-18: `defineConfig`, one validator, `fast config`, `lang` and viewport), PRD-131 icons (done 2026-10-19: `~icons/<set>/<name>`, typed, inline SVG, allowlist-sanitized `?component`), PRD-132 `searchParam()` (done 2026-10-19), PRD-134 page return values (done 2026-10-19), PRD-133 `data-*` and active links (done 2026-10-19, links stay on the SSR fast path), PRD-135 `searchParam()` parity with nuqs (done 2026-10-20: parsers, throttled URL, typed links), PRD-137 `batch()` settles every signal before notifying (done 2026-10-20), PRD-77 headers and CSP (done 2026-10-24: strict CSP and headers by default, typed `security` config; leak fix hotfixed 2026-10-23), PRD-78 request boundary (done 2026-10-26), PRD-145 validated input (done 2026-10-27), PRD-149 to 151 flows (done 2026-10-28), PRD-49 forms submit with JavaScript off (done 2026-11-06), PRD-139 queries with the same key share one request and result (done 2026-11-05, PR #24), PRD-140 persisted `state()` and `store()` (done), PRD-143 HTML sent once and compressed (done 2026-11-05, PR #24; also fixed `fast build` baking one CSRF token into prebuilt pages), PRD-144 user preferences right on the first paint, every render mode (done 2026-10-28), PRD-141 reactive work cleaned up on unmount, `query().dispose()` (done 2026-10-25), PRD-129 typed env (done 2026-11-06), PRD-127 SEO (done 2026-11-06), PRD-128 web manifest (done 2026-11-07), PRD-130 deploy kit (done 2026-11-07). Then page `meta`, smart prefetching. Next the hydration and reactivity track: PRD-87 task 2 (done 2026-10-24: `For` rows fire `onUnmount`, `onMount` only in the document), PRD-91 (effects do
   not pile up; the client suite shows 24 MB kept after run-clear against 1.2 to 2.4 MB), PRD-94
   (`For` touches only what changed; swap rows 174.8 ms against Solid 20.4), PRD-90 (linear
   hydration, proven with the `self` suite).
2. PRD-88 route types (done 2026-11-07).
3. PRD-69 lazy client routes (done 2026-11-07).
4. PRD-89 and PRD-102 designs together (loaders that return `query()`, async components and streaming), for user approval. PRD-101 (Dynamic children) is a small bug fix that can run any time.
4b. PRD-100 @fast/auth on Fast's server and in the browser (after PRD-68 and PRD-88), then PRD-98 create-fast's auth option.
5. PRD-79 tasks 4 and 5 (reference app suite, `/benchmarks` page).
6. PRD-92 production server ships no dev code, then the Phase 3 table below.
7. PRD-138 e2e suites from different checkouts do not collide on a port (Shipped 2026-10-25; hit during PRD-136, 2026-10-20). A small dev-tooling fix that can run any time.
8. Flows, the USP (approved 2026-10-25; started now on the user's word, ahead of the post-beta slot in PRD-149's Q9): PRD-149 the engine (no unbuilt dependencies), then PRD-150 the page side (after PRD-149, PRD-78 and PRD-145), then PRD-151 Studio and `fast flows` (after PRD-149).
9. PRD-154 Studio workbench, owner of PRD-154 to 158 (approved 2026-11-07): `fast studio` becomes where the app is built, not only inspected. Design canvas first (PRD-154 task 1), approved by the user before any build. Positioning: a framework with an AI-native Studio, local, the user's own Claude, generators first. Runs after PRD-88 and PRD-69.
10. PRD-159 autopatch (approved 2026-11-16; decisions 1a, 2a, 3B for now): running apps swap in signed Fast patch releases with no downtime, shields cover the gap, `fast patch` makes it permanent. Tasks 1 to 4 build and test with a local feed after PRD-154 step 4 merges; task 5 goes live once Fast is public. Hardware 2-of-3 keys replace the single key after launch.

### Decisions taken by the PM on the user's delegation (2026-10-11), for later review

1. v0.2.3 is released from `main` locally once milestones M1 and M2 are merged and every check
   passes. No push and no npm publish without the user.
2. The release tool is fixed first, with a test, so a template sync can be recorded for the next
   version; then the release is clean.
3. Phase 0 (name, licence, CI): the PM drafts options as PRDs; the user decides anything public.
4. Local server benchmarks drop the 1000-connection level: macOS caps the listen backlog at 128
   and raising it needs sudo.
5. Local `main` is fast-forwarded to `feat/export-routes` after each verified milestone; nothing
   is pushed.

### Rendering and caching direction (2026-10-12)

Report: https://claude.ai/artifact/Vd8utkGvyuQjC3PaGzB7yT. PRDs are to be written from it.

Decided by the user:
- Pages and components are static by default. A part becomes dynamic only where its code needs
  the request.
- Value-level escape hatches are `ssr(expr)` and `csr(expr, placeholder?)`, which replace
  `dynamic()`. The compiler rewrites `expr` into a thunk. `ssr()` computes the value on the server
  for every request, and only the DOM nodes that read it become holes. `csr()` compiles to
  `state(placeholder)` plus `onMount(() => set(value))`; without a placeholder its type is
  `T | undefined`, and `csr(() => import("lib"))` covers browser-only libraries. There is no
  `clientOnly` and no `{ client: true }`. `<Dynamic>` keeps its name (option A). The docs say
  that `ssr()` means "every request", not "server-rendered".
- Compiler sugar is acceptable when it compiles down to a plain function that users can also
  call by hand.

PM defaults, open to change:
- Static or dynamic is detected from tracked request reads (cookies, headers, query, session,
  params). `renderMode` overrides it. The cache key is what the render read.
- A bare `Date` or `random` on a static page is frozen, with a dev warning; strict mode turns it
  into a build error. The dev warning suggests `ssr()` (per request) or `csr()` (local time,
  browser only).
- Data cache API: no directives (user, 2026-10-12). The user asked for "magic": automatic
  wherever expectations hold. The rule is to cache only what Fast can prove fresh, and to keep
  everything else fresh with the reason shown. See the magic map in the caching PRD. Manual
  surfaces are kept for overrides: `export const cache`, `<Cache>`, `<Dynamic>`, a `cache(fn)`
  wrapper, and `revalidate.table/tag/path`.
- Revalidation is `export const revalidate` on a timer, plus `revalidate.tag()`,
  `revalidate.path()` and `{ now: true }` on demand. Pages inherit the tags of the data they used.
- Static components ship no JS. The compiler detects them, with no annotation (option A).

Caching and invalidation, decided by the user (2026-10-12):
- Database tags: a cached read through Fast's own `createDb` is tagged by the tables it reads, and
  a write through it invalidates only those tags. (Moved off `@fast/db`, which PRD-108 deletes:
  the user decided on 2026-10-14 to remove Drizzle.) Raw SQL and outside writes are the developer's
  job, through on-demand APIs. The feature has an off switch.
- Read-your-own-writes: an invalidation inside `rpc()` is immediate for the caller and refreshes
  in the background for everyone else.
- The `rpc()` reply carries the invalidated tags. The client refetches `query()` and drops cached
  navigations that depend on them.
- A `Cache-Tag` / `Surrogate-Key` header is sent now; CDN purge adapters come after launch.
- One server uses memory and several use Redis, with invalidations published to every instance.
  Fix the local tag-version copy in `@fast/cache` first.
- Lifetimes are named (`"1m"`, `"1h"`, `"1d"`, `"max"`), or `{ stale, expire }` in seconds.
- The build id is in every page-cache key. Data caches survive a deploy by default.
- `fetch` without cache headers is not cached (user). For internal data, use `rpc()`, not `fetch`
  to the app's own routes. During SSR an `rpc()` is a direct call, so its `@fast/db` reads are
  tracked. A dev warning fires when server code fetches its own origin.
- PM defaults: unknown I/O (npm drivers, raw sockets) keeps that part dynamic and is named in the
  build report. Database invalidation is by table first; invalidation by row for primary-key
  queries is a follow-up, and joins and aggregates fall back to by-table.

PRD-106 (`public/` folder, 2026-10-13) runs after PRD-68 round 2: both change `fast start`'s
routing.

PRD order:
1. Cache bug fixes: the loader runs before the cache check, `revalidate = 0` becomes 60, the
   query string is missing from the key, ISR headers are dropped, the docs are out of sync.
2. PRD-103.
3. Request reads as tracked reads: PRD-160 (static by default, done 2026-11-22) uses PRD-105's tracker to resolve
   every undeclared page to static or SSR.
4. Data cache and revalidation.
5. Dynamic values, `ssr()` and `csr()`.
6. Static components: static pages are PRD-160; static components that ship no JS remain their own PRD.

### PRD-161: typed routes object (done 2026-11-22)

`import { routes } from "@fast/core"`: `routes.about` is `"/about"`, `routes.blogs.slug({ slug })` builds a checked URL. Depends on PRD-74 and PRD-88 (both done). Builds after PRD-160 task 2, since both touch the route scan in `packages/cli/src/index.ts`.

### PRD-162: special columns and a typed table API (done 2026-11-23)

`column.uuid()`, `boolean()`, `timestamp().defaultNow()`, `json<T>()`, `enum([...])`, `.references()`, and `db.<table>.insert/find/update/delete/count` typed from the schema. Takes over PRD-54's typed-rows task. Builds after PRD-160 and PRD-161.

### PRD-163: insert trusted HTML (done 2026-11-25)

`<article innerHTML={trustedHtml(html)} />` and a built-in `sanitizeHtml`, rendered on the server and adopted by hydration. Builds right after PRD-161, before PRD-162.

### PRD-164: Markdown files as components and pages (done 2026-11-25)

`import Post, { meta } from "./post.md"` and `routes/about.md` as a page, compiled with `Bun.markdown` at build. Builds after PRD-162; uses PRD-163's sanitizer for raw HTML in Markdown.

### Releases

- v0.2.3 is approved in principle; the open choices are what to release (`main` as is after every
  check, a release branch from `4687bcb`, or wait) and the `.synced-version` warning (fix the release
  tool to record a sync for the next version first, or release with the warning).
- The user's `prds/RUNBOOK-user-test.md` in `fast-main` is untracked and theirs: move it aside for a
  release, never commit it.

### Done recently

PRD-103 (static, ISR and PPR pages hydrate, `export const hydrate = false` opts out), `main`
fast-forwarded to `693608d` and pushed on 2026-10-15 with the user's yes.
PRD-74 (routes from exports), PRD-84 (SSR evaluates once, `For` hydrates by row), PRD-69 (blog drafts, app since removed; the task is gone from `prd.json`), the `create-fast` git isolation fix, the 0.x release renumbering.

### Loose ends with no owner yet

- PRD-133 review (low): `_markedStaticHtml` cache clears wholesale at 64 entries (use LRU); unencoded non-ASCII hrefs are marked only after hydration; an app-authored server `aria-current="page"` is treated as Fast's.
- PRD-131 follow-up (medium): apps made before PRD-131 have no `.fast/icons.d.ts` in tsconfig `include`, so editors report `Cannot find module '~icons/...'` while the app works (user hit it 2026-10-19). `fast dev` should warn once with the line to add, or include `.fast/*.d.ts` in the scaffold.
- PRD-131 review (low): `?component` SVGs keep `id`, so an icon can clash with page ids and `use href="#id"` can reach them; prefix ids per file.
- PRD-131 follow-up (low): print each icon set's license (from its JSON `info.license`) in the build output, flagging sets that require attribution.
- PRD-125 review gaps (low): client navigation to an unmatched path keeps the previous title; no test for hash-only navigation keeping the title; client bundle size change not measured.
- PRD-124 limits (low): wrapped components (`memo(...)`), h()-only components and chains with a call are not aliased; reads before the declaration lose TDZ.
- PRD-122 review notes (low): `shouldIgnore` matches basenames only; a `bun build` of the packages writing `dist` triggers the notice.
- PRD-120 review nits (low): unmerged `class={false}` renders "false"; a reactive `class` set to null removes the attribute where `className` sets "".
- Server state bugs found by the server-state guide (2026-10-17), fixed by PRD-117:
  a module-level `compute()` keeps its first server value for the process (and `url` read outside a
  page scope), so `compute(() => url.pathname ...)` in `stores/` renders the first visitor's value for
  everyone (`packages/core/tests/ssr/server-state-lifetime.test.ts`); a `<Show>` branch the server got
  wrong survives hydration (`packages/core/tests/ssr/hydrate-server-mismatch.test.ts`,
  `tests/e2e/server-state.spec.ts` fixme); a module-level `query()` in `fast start` runs once at
  startup with `url` = `http://localhost/`; an ISR page that renders module state another request wrote
  is cached and served as HIT (PRD-105 read tracking misses it).
- PRD-113 follow-ups: measure the `ssr` bench route against PRD-68's numbers (an imported `.map`
  now costs one compute per request, pre-112 had none); document the plain-then-reactive limitation
  in the reactivity docs; check that a getter that builds DOM and comes back plain retires its scope.
- PRD-111 follow-ups (low): stale comment at `packages/cli/src/build.ts:45` (the hydrate mark now
  covers SSR too); link interception has no app-wide off switch in dev or start, only the per-link
  rules (modifier keys, `target`, `download`), decide with PRD-112 prefetch config.
- PRD-110 follow-ups (low): no PPR page under a nested layout in the e2e fixture; the plain-SSR
  native fast path now needs every layout module loaded, measure it in the next bench run.
- PRD-103 follow-ups (low): no test with `ssr: { templates: false }` on cached pages, no e2e for a
  PPR page with `hydrate = false` or a delayed hole patch. Release note: a `dist/static` built before
  PRD-103 has no client script, rebuild it.
- PRD-108 follow-up: the no-drizzle guard fails on any older checkout, because `bun install`
  leaves an untracked `packages/db/node_modules`. Make the guard check tracked files only.
- PRD-109 follow-ups (low): one edit can still match short ordinary words (`math` to `path`,
  `tile` to `title`); a case change plus a typo is silent.

- A page whose default export is async crashes the server process with an unhandled rejection.
  This predates PRD-68 round 2 and was found by it (2026-10-14). It needs a fix and a test, and
  it ties into PRD-102 (async components).

- From the stream A review (2026-10-13):
  - the client-supplied Host header reaches cached fills while no cache key includes the host,
    a cache-poisoning risk that round 2 is fixing;
  - function-valued request fields are not recorded as reads;
  - `/__fast/rpc/` with a trailing slash can reach a root catch-all;
  - the pre-rendered header parity test depends on what headers Bun adds.

- PRD-105 follow-ups from the final review (2026-10-13), all low:
  - `in` and `Object.hasOwn` checks on `Fast.server.headers`, and `request.body`, are not
    tracked as request reads;
  - module-level code (`query()` at import) runs outside the fill;
  - the lazy session, user and locale getters in `renderToString` add work to every SSR render,
    so build them only for tracked fills;
  - production gives no warning the first time a page goes to BYPASS;
  - reading back a key the fill set, and `console.log(Fast.server)`, count as reads.

- Unescaped output (stream B follow-up, 2026-10-13): a component that returns a plain string has
  it treated as markup, and `Portal` inlines string children with `String(c)`. Both are XSS risks
  when user data flows in. Fix them on the runtime and compiled paths alike.

- Found by the stream B review (2026-10-13): the SSR id and event registries are module-global
  and reset on every render. With async rendering, two concurrent requests that await mid-render
  can mix ids, or one request's hydration state can reach another's `fast-state`. This needs its
  own PRD before PRD-102 (async components) ships.

- Found by the batteries benchmark (2026-10-12):
  - a plain throw in a route handler answers `{"error":"<message>"}`, which leaks the message
    (PRD-78), and Fast has no app-level error hook;
  - a root `_middleware.ts` adds `{"__fastMiddlewarePrefixes":[""]}` to every page's state;
  - the docs use `Fast.server.requestId`, but `FastServerContext` has no such field.

- PRD-105 follow-ups (found 2026-10-12): in dev, styles collected during a render are missing on a
  cache hit, unless PRD-105 fixed it; a client navigation's `X-Fast-Loader` request runs the loader
  live instead of using the cache; in `fast start`, a module-level `query()` on an ISR page never
  refreshes, because the module is not re-imported.

- PRD-74 follow-ups in its solution note (dev and start disagree on shared module state, socket
  module state re-runs on dev edits, `url` outside page requests, parser gaps, `__fastDevName` with a
  trailing comma, Studio Apply e2e late write, 4 sequential-only `reactive_props` failures).
- Runbook findings to log; release tool writes CHANGELOG preamble lines below each entry; stale
  website docs page and `docs/getting-started/index.mdx`.
- PRDs that still name the removed `apps/blog` and `apps/riffline`.
- Production browser builds print dev-only warnings: `_isDev()` reads `process.env.NODE_ENV`, which
  is undefined in the browser and nothing defines it in `fast build` (found in PRD-95's review).
- `<Show>`/`<Match>` with a single `{() => ...}` child are double-wrapped, and a `<Show>` fallback
  built with JSX at module level is escaped as text in SSR (found in PRD-95).
- Flaky e2e under load: two `tests/e2e/studio.spec.ts` tests failed once with
  `net::ERR_INCOMPLETE_CHUNKED_ENCODING` while the machine was busy (2026-10-11), passed on rerun.
- A long-lived `compute()` leaves one stale scoped effect in its dep's effect set per evaluation,
  so the set grows with every write and a write gets slower over time (found in PRD-95 task 2:
  100k writes to one state -> compute pair did not finish in two minutes). Owned by PRD-91.
- `{cond.value && <X/>}` remounts X on every write to X's own dependencies, resetting X's local state
  (the outer compute tracks X's inner compute; found in PRD-95's final review). Needs its own PRD.
- Unkeyed `<For>` after hydration: replacing `["x","y"]` with `["p","q","r"]` renders "xyr". PRD-94 does not fix it (its FR3 keeps unkeyed matching as is); it needs its own PRD.
- The built server bundle `.fast/dist/server/index.js` crashes on boot (ENOENT `.fast/dist/package.json`);
  `fast start` does not use it (PRD-92).
- `ctx.cookies.set()` stores the value but nothing writes a `Set-Cookie` header, although
  `docs/server/context-and-api-routes.mdx` says writes are staged onto the response (found 2026-10-11).
- A 500 response carries the error message in production too (`routeFailed`, `invokeRouteHandler`),
  although the docs say it is not exposed (PRD-78 owns hiding it).
- Debounced events written as `[fn, 500]` or `onDebouncedChange:500` lose their handler at
  hydration (the compiler wraps them in an IIFE); hydration also hard-codes 300 ms (no PRD owns this yet; PRD-96 does not cover it).

- Docs that disagree with the code (found 2026-10-11 while building the Fast Field Guide); also `docs/routing/export-based-routing.mdx` says `export const Page` works as a page, but the scanner only accepts `default` (found by the changelog work): ISR
  (`handleISRRequest(cacheKey, revalidateSeconds, renderFn)`, apps use `renderMode = "isr"` plus
  `revalidate`), static (`buildStaticPages(routes, { outputDir })`), debounced events receive the
  value string with `onDebouncedChange:300`, `hydratePortals` is exported only from `@fast/core`,
  `desc` is not exported from `@fast/db`, `fast db:migrate` only applies `.sql` files, OAuth
  providers need `{ clientId, clientSecret }`, `json()` is an app helper, and the website docs page
  still says `bun create fast`, documents a nonexistent `<Dynamic client>` and shows `GET({ sse })`
  (the real form is `export const GET = sse(...)`). One docs-sync PRD should fix all of them.

## What is true today

Established on 2026-10-09 by running and reading, not by memory.

| Claim | Evidence |
|---|---|
| The suite is green | `bun run test`: 2064 pass, 15 skip, 0 fail. Plain `bun test` also collects the Playwright specs and is not the gate |
| 48 of 53 PRDs are complete | `prds/INDEX.md`. PRD-59 (`bind:value`) closed today, uncommitted |
| **`create-fast` on npm belongs to someone else** | `npm view create-fast`: maintainer `wasmts`, created 2022-09-10. `bun create fast` outside this monorepo installs a stranger's package today |
| `@fast/*` is unpublished, scope ownership unknown | `npm view @fast/core` is a 404. A 404 does not mean the scope is free |
| "Fast" is a crowded name | Microsoft FAST, Fastify and fast.com already exist in this space |
| No LICENSE, no root README | Root listing. Nobody can legally use an unlicensed package |
| No CI at all | No `.github/`. Releases are local tarballs from `bun run release`; nothing outside this machine runs a test |
| Local tags already say v1 | `v1.0.0`, `v1.0.1`, and every `package.json` reads `1.0.1`. Never published, so nothing depends on them |
| The remote repository is not reachable from the active GitHub account | `origin` is `tusharjain3105/fast`; `gh repo view` from `tushar-tequity` cannot resolve it |
| The website is built but its PRDs are not ticked | `apps/website/routes` has landing, docs, compare and eight examples; PRDs 40 to 44 read 2 of 24 tasks passing (PRD-42 tasks 1 and 2) |
| Security PRD numbers collide | `ROADMAP-security-by-default.md` drafts PRD-58 and PRD-59. 58 is reserved by gap closure, and 59 is the shipped binding PRD. Renumbered below to PRD-77 and PRD-78 |

## The critical path

```
Phase 0 name, scope, licence, repo, CI            (blocks everything public)
   |
Phase 1 housekeeping                              (small, parallel with 0)
   |
Phase 2 security by default                       (PRD-77 is the long pole)
   |                                    PRD-79 benchmarks run beside 2 and 3
Phase 3 freeze the surface:
          PRD-74 -> 69 -> 79 tasks 1-3 -> 68 -> 70    (74 and 68 are breaking)
          then PRD-54, PRD-56 + PRD-60
   |
Phase 4 publish: PRD-57, a real install from the registry, in CI
   |
Phase 5 launch: website, docs, numbers, announcement
```

PRD-77 (headers and CSP) is the largest item before launch. Start it as soon as Phase 0 is through,
and run PRD-79 alongside it, because PRD-77 touches every inline script SSR emits.

---

## Phase 0: the name and the safety net

Nothing here is code. All of it is permanent once it is public, which is why it goes first.

| Item | Done when |
|---|---|
| Validate the name | `/marketing name` run on "Fast" and two or three alternatives: npm, GitHub, trademark, domain and search collisions. Keep or rename, decided and recorded here |
| Secure the npm scope | An npm org owned by you for the chosen scope, with 2FA on. `@fast` if it is genuinely free, otherwise a scope you can hold |
| Secure the scaffolder name | `create-<name>` unclaimed on npm and reserved by publishing a placeholder. `bun create <name>` resolves to `create-<name>`, so this name *is* the install command |
| Rename in code, if renamed | Package names, the `fast` CLI bin, docs, website, templates and `create-fast`'s update notice, done in one commit |
| Licence | A `LICENSE` at the root and a `license` field in every `package.json`. MIT is the norm for a framework |
| Root README | What it is, the one install command, a 20-line example, the gap list link |
| Repository | The public home decided (personal or org account), reachable from the account that will publish, `main` pushed |
| CI | GitHub Actions on every push: `bun run test`, `bun run check`, the Playwright suites, and every app built. The cleanup roadmap flagged its absence; a public project cannot ship without it |

**Risk.** Registering a scope or a placeholder package is outward facing and close to permanent.
Each one is confirmed before it happens, not batched.

## Phase 1: housekeeping

Small, independent, and each one makes the status honest.

- **Commit PRD-59** and cut a release, then run `/sync-create-fast`. Scaffolds currently install
  1.0.1, which predates `bind:`, so a fresh project's `bind:value` silently binds one way.
- **Close or rewrite PRDs 40 to 44.** Audit each against `apps/website`, tick what exists, and fold
  what is missing into Phase 5 rather than leaving five "Not started" rows that are not true.
- **Renumber the security PRDs** before any folder exists: headers and CSP becomes **PRD-77**, the
  request boundary **PRD-78**, production preflight stays **PRD-60**. Update
  `ROADMAP-security-by-default.md` and its "Changes to the gap-closure roadmap" section.
- **Add the two missing gaps** to `docs/README.md` and the comparison page: no security headers, no
  CSRF protection. The gap-closure rule applies: the list is true on the way in as well as out.
- **Record the two PRD-59 follow-ups** on the gap list or as issues: TypeScript accepts a plain value
  under `bind:` (only the compiler rejects it), and `bind:value={f.valid}` fails at runtime rather
  than at compile time.

## Phase 2: secure by default

Specified in [ROADMAP-security-by-default.md](./ROADMAP-security-by-default.md). Depends on PRD-48,
which is done.

| PRD | What | Size |
|---|---|---|
| PRD-77 | Headers and strict CSP, nonce or hash per render mode, with no configuration | Large |
| PRD-78 | The request boundary: CSRF for non-JSON posts, hardened cookie defaults, no leaked error messages, body-size cap | Medium |
| PRD-145 | Runtime validation: `route()` and `rpc(schema, fn)` with any Standard Schema library, `validation: "required"` by default, 422/400 problem+json, response schemas that never leak an undeclared field, JSON body guard. After PRD-78 | Large |
| PRD-146 | `rateLimit()` middleware and the real client IP behind a proxy (`server.trustProxy`). After PRD-78 | Medium |
| PRD-147 | Request timeout, access log, host allowlist. After PRD-146 | Small |
| PRD-148 | `sanitizeHtml()` and a raw-HTML prop that accepts only its output. Any time | Small |

The security roadmap's four open questions are answered before PRD-77 starts. This roadmap answers
one of them: the apps in `apps/` migrate **during** the work, because they are the only evidence the
defaults do not break a real application.

## Phase 3: freeze the surface

Publishing freezes the API. Everything that would be a breaking change afterwards happens here.
PRD-74, 69, 79 (tasks 1 to 3), 68 and 70 land first, in that order, because 74 and 68 break the
route and server surface that PRD-56's hygiene pass then freezes.

| PRD | What | Size |
|---|---|---|
| PRD-74 | Routes are files, exports decide: `path` override, `socket`, `loader`, route map, minimal `Ctx` and `error()`, no `page`/`route` aliases | Large, breaking |
| PRD-88 | Route types from `./$types` (no path written), typed `publish` topics, body parsed only if read, `[id]` in `path` | Medium |
| PRD-89 | Prerendered loader pages (`entries()`), and loaders that return a `query()` | Medium, design first |
| PRD-69 | The browser loads only the visited route, proven on `apps/starters/blog` | Medium |
| PRD-79 tasks 1 to 3 | The `bench/` harness, the `self` suite (PRD-55), and the client and `server` suites, which PRD-68's gate reads | Medium |
| PRD-68 | Fast's own server: Elysia removed from every package, proven faster | Medium, breaking |
| PRD-70 | Server parity: context, body parsing, response helpers, errors, crash safety, request id and timeline | Large |
| PRD-54 | One database layer: `@fast/core/server` stays (`@fast/db` already removed by PRD-108), plus `db:new` (typed rows moved to PRD-162). Done 2026-12-04 | Small, breaking |
| PRD-80 | Fresh data after a change: route data reloads on navigation, `invalidate(key)` | Medium, after the route loader |
| PRD-92 | The production server bundle ships no compiler, dev server, HMR or Studio code | Small |
| PRD-56 + PRD-60 | Public API hygiene (every underscore export promoted, hidden or removed) merged with production preflight, since both own "`fast start` serves a stale build" | Medium |
| PRD-79 | Benchmarks: one `bench/` harness with the PRD-55 `self` suite, js-framework-benchmark, a server suite (Elysia, Hono, Express) and a reference app across Next.js, SvelteKit, SolidStart, TanStack Start and Astro | Large, started in Phase 2 |

PRD-79 (which delivers PRD-55) gates launch for a reason beyond regressions: the framework is named for speed, and the
comparison page currently says it has no numbers. A beta that leads with "fast" needs at least the
numbers the architecture claims.

## Phase 4: publish

PRD-57, as specified in [ROADMAP-gap-closure.md](./ROADMAP-gap-closure.md), with these settled:

- **Version.** Publish as `0.x`. The local v1 tags were renumbered to 0.1.0 to 0.2.1 on 2026-10-10
  and local releases continue from 0.2.2; a `0.x` tells adopters the API may still move.
- **The release workflow moves into CI.** `bun run release` stays the local dry run; publishing
  happens from a tagged CI run with npm provenance, never from a laptop.
- **The test that matters**, in CI, on every release: scaffold outside the monorepo, install from
  the registry, type-check, dev-serve, build and start. Every `create-fast` option combination.

**Risk.** The only irreversible step on this roadmap. Phases 0 to 3 are done first, and the first
publish is a prerelease tag (`npm publish --tag beta`) so `latest` is only moved once the
outside-the-monorepo install has passed from the registry itself.

## Phase 5: launch

| Item | Done when |
|---|---|
| Website hosting | A host that runs Bun decided, the website deployed from CI, on its own domain |
| Docs pass | Every page in `docs/` read against the published packages, install commands using the real names |
| Numbers | PRD-79's `/benchmarks` page, with method, machine and versions stated, linked from the comparison pages |
| Gap list | Current, honest, and linked from the README and the landing page |
| Feedback path | GitHub issues and discussions open, with templates |
| Announcement | Positioning and channels planned with `/marketing launch`. Headline candidates: fine-grained reactivity with no virtual DOM, strict CSP by default, full stack in one Bun process |

## Launch gates

All of these are true before the announcement, each checked rather than remembered:

1. `bun create <name> app && cd app && bun install && bun run dev` works on a clean machine, from the
   registry, with every scaffold option.
2. A scaffolded app with no configuration serves a strict CSP and the full header set.
3. CI is green on `main`, including every Playwright suite and every app build.
4. No underscore export in a public barrel without a documented reason.
5. The gap list matches reality, both directions.
6. Benchmark numbers are published with their method.
7. LICENSE, README and changelog exist and say the same version as npm.

## After the beta, toward 1.0

The rest of the gap-closure roadmap, in its dependency order:

- **PRD-49** form progressive enhancement (done 2026-11-06).
- **PRD-50** is retired: PRD-74 delivers the route map and typed params before the freeze, and
  PRD-73 delivers typed `navigate()` and `<a href>` checking.
- **PRD-51** stable hydration identity, then **PRD-52** streaming SSR and **PRD-58** hot replacement
  for hydrated components.
- **PRD-53** ISR on-demand invalidation.

1.0 is declared when the gap list holds only the deliberate constraints (Bun only, layout reload),
and beta users have upgraded through at least one breaking release without a migration surprise.

## Open questions

1. **Keep "Fast"?** Answered by Phase 0's research, not here.
2. **Personal account or an organisation** for the repository and the npm scope? An organisation
   survives a change of maintainer and reads as more serious to adopters.
3. **Which licence?** MIT proposed.
4. **Where does the website run?** It needs a Bun runtime, which rules out pure static hosting for
   the SSE and WebSocket examples.
