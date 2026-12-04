# Roadmap: closing the gaps

Fast's documentation lists the things it does not do. This is the plan to remove that list, so
what the framework promises and what it delivers are the same thing.

Scope decisions taken before writing this:

1. **Every gap closes.** The target is not parity with Next.js or TanStack Start. It is that no
   honest reader of the docs finds a hole.
2. **Bun-only is the thesis, not a gap.** It comes off the gap list and becomes a stated
   constraint. `Bun.serve`, `Bun.build`, Bun's SQLite and Redis clients are load-bearing, and
   abstracting them costs the speed the framework is named for. No Node build target.
3. **Server functions lead.** Forms, the client/server boundary and typed data loading all improve
   once RPC exists, and building them first means building them twice.

Twelve PRDs, numbered 47 through 58. The duplicate PRD numbers and the drifted `INDEX.md` were
handled in [the cleanup](./ROADMAP-cleanup.md) rather than here: the index is generated now, and
the duplicates are recorded rather than renumbered.

## Coverage

Every item on both gap lists, and where it closes. The two lists have never fully overlapped, so
this table is their union rather than either one of them. Counting entries here was tried and
dropped: the count went stale twice in a single day, which is the same failure `INDEX.md` had.

| Gap, as published | Closes in |
|---|---|
| Packages are not published | PRD-57 |
| Bun is required | Reclassified. The thesis, not a defect |
| Server functions are designed, not built | PRD-47, done |
| No server-side middleware | PRD-48, done |
| Routes, path params and search params are untyped | PRD-50, delivered by PRD-74 and PRD-70's roadmap item 7 |
| No streaming SSR | PRD-52, blocked on PRD-51 |
| No progressive enhancement for forms | PRD-49 (done 2026-11-06) |
| ISR invalidation is TTL-only | PRD-53 |
| Hot reload does not cover everything: layout edits | Reclassified. A layout reload is the correct answer |
| Hot reload does not cover everything: a component that has only hydrated | PRD-58 |
| Two database layers share the name `createDb` | PRD-54 |
| Fourteen underscore-prefixed internals are exported | PRD-56 |
| No benchmark harness | PRD-55, delivered by PRD-79 |
| `fast start` does not check that the build is current | PRD-56 |
| `detectRenderMode` is exported and never called | Closed in the cleanup. Off the barrel, and its parked status documented |

Found outside the published lists, while writing this plan or while working since. One of them
has since been added to `docs/README.md`, so the heading is where they were found, not where they
are recorded now:

| Found outside the published lists | Closes in |
|---|---|
| Hydration binds by position, so streaming cannot be built | PRD-51 |
| A component that has only hydrated reloads on edit instead of swapping | PRD-58, blocked on PRD-51 |
| `prds/INDEX.md` has drifted: duplicate numbers, wrong progress line | Closed in the cleanup. Generated from the directories |

### The rule that keeps this honest

**A PRD is not done until it has deleted its own line from both gap lists.** Every PRD below
carries that in its acceptance criteria. The lists in `docs/README.md` and in the comparison page
are the promise; leaving a closed gap listed is as wrong as leaving an open one unlisted.

## Before anything starts

Done. `feat/hmr`, `feat/server-functions` and PR #14 are all in `main`, and the stale HMR line in
`docs/README.md` was corrected. Nothing blocks PRD-48.

## Dependency order

```
PRD-47 server functions
   ├── PRD-48 middleware          (wraps route handlers and RPC calls)
   └── PRD-49 form progressive enhancement
PRD-50 typed routes               (retired: delivered by PRD-74, then PRD-70 roadmap item 7)
PRD-51 stable hydration identity
   ├── PRD-52 streaming SSR       (blocked until 51 lands)
   └── PRD-58 HMR for hydrated components (blocked until 51 lands)
PRD-53 ISR on-demand invalidation (independent, small)
PRD-54 one database layer         (independent, small, breaking)
PRD-80 fresh data after a change  (after the route loader, which shipped in PRD-74)
PRD-55 benchmark harness          (delivered by PRD-79; start early, gates PRD-57)
PRD-77 headers and CSP            (security; ROADMAP-launch.md Phase 2)
PRD-78 request boundary           (security; before PRD-49)
PRD-56 public API and hygiene     (needs everything above settled: 47-55, 58, 77, 78, 80)
PRD-57 publish to npm             (last, and irreversible)
```

---

## Phase 1: the boundary

### PRD-47 Server functions

**The gap.** There is no way to call server code from a component. Every server interaction is an
HTTP endpoint you write and a `fetch` you write, with no shared types across the two.

**What it is.** A marker that makes a function server-only, a compiler pass that replaces its body
with a typed call in client builds, and a runtime that routes those calls. The naming candidate
from the earlier design discussion is `expose`.

**What already exists to build on.** PRD-38 strips handler exports from client bundles. The
`.server.ts` convention plus generated throwing stand-ins (`serverOnly()` Proxy) already prove the
mechanism for keeping server code out of the browser. The request context and cookie plumbing are
in place.

**Acceptance sketch.**

- A function marked as exposed is callable from a component with its argument and return types
  intact, and its body never reaches a client bundle. Verified by grepping a real production build,
  not by reading the source.
- A call that throws on the server surfaces as a rejected promise on the client, with the message
  preserved and the stack not leaked.
- Arguments and return values round-trip for the types the framework claims to support, and a type
  it cannot serialise fails at build time rather than silently at runtime.
- An exposed function reads the same request context as a route handler: cookies, session, params.
- Calling an exposed function from outside the app (a bare `curl` at the RPC endpoint) is subject
  to the same authentication as any other handler.

**Risk.** This is the security boundary of the framework. A mistake here either ships server code
to the browser or creates an unauthenticated endpoint that reaches the database. The PRD needs an
explicit threat model section, and the tests need to include the negative cases: an unauthenticated
call, a forged payload, a function that was never exposed.

**Size.** The largest item on this roadmap. Expect it to need its own sequence of sessions.

### PRD-48 Middleware

**The gap.** Every protected handler authenticates itself. There is no single place for a
cross-cutting concern, so adding one means editing every handler and hoping none was missed.

**What it is.** A `_middleware.ts` convention beside routes, composed by directory depth, with
access to the request context and the ability to short-circuit by returning a `Response`.

**Design questions the PRD has to answer.**

- Ordering and composition when several levels declare middleware.
- Whether it wraps RPC calls as well as route handlers. It should, or the boundary has two
  different security models.
- How it relates to the existing `GuardFn` route guards, which already do a narrower version of
  this. Two mechanisms doing one job is how the two `createDb` functions happened.

**Acceptance sketch.** A middleware at a parent directory runs for every route beneath it,
including RPC calls, including API verb exports. Returning a `Response` stops the chain. Throwing
is caught and becomes a 500 with the error logged and not exposed.

**Size.** Medium. Mostly design, once the ordering rules are settled.

### PRD-49 Form progressive enhancement (done 2026-11-06; see prds/prd-49-form-progressive-enhancement)

**Written up as [prd-49-form-progressive-enhancement](./prd-49-form-progressive-enhancement/prd.md)** (approved 2026-10-23); the sketch below is kept as history.

**The gap.** A Fast form needs JavaScript to submit. A slow connection, a failed chunk, or a
browser extension breaking a script means the form does nothing.

**What it is.** `form()` renders a real `<form action method>`. Without JavaScript the browser
posts it and the server responds with HTML. With JavaScript the existing client path intercepts as
it does now.

**Depends on PRD-47** for the action target, so the same function handles both paths.

**Acceptance sketch.** With JavaScript disabled in a real browser, submitting the form reaches the
server, mutates, and returns a rendered page with validation errors shown. With JavaScript enabled,
behaviour is unchanged from today. Both verified in a browser, not in happy-dom.

**Size.** Medium, and mostly about the no-JavaScript response path, which does not exist today.

## Phase 2: types and rendering

### PRD-50 Typed routes, params and search

**Status: retired (2026-10-10).** Delivered by PRD-74, which generates the route map from file
paths and `path` exports and types `Ctx<P>`, `LoaderArgs<P>` and params from it, and by item 7 of
PRD-70's roadmap (numbered 73 there, no folder yet), which checks `navigate()` and `<a href>`
against that map. The text below is the original brief, kept so references resolve.

**The gap.** Routes, path params and search params are plain strings. A typo in a path is a runtime
404 and a renamed param is a silent `undefined`.

**What it is.** A codegen step that scans `pages/` and emits route types: a union of valid paths,
the params each one declares, and search param types where a route declares a schema. `navigate()`
and `ctx.params` consume them.

**The conflict worth naming.** Typing `<a href>` is the part TanStack Start solves with a `<Link>`
component, and Fast deliberately uses plain anchors so navigation works before JavaScript loads.
Options are a template-literal type on a helper, an optional typed `<Link>` alongside anchors, or
accepting that anchors stay untyped and only programmatic navigation is checked. The PRD must pick
one and say why; this is a thesis question, not an implementation detail.

**Acceptance sketch.** Renaming a route directory makes every `navigate()` to the old path a type
error. Reading a param that the route does not declare is a type error. Codegen runs in dev on
route changes and in build, and a stale generated file cannot silently pass a build.

**Size.** Medium. The codegen is straightforward; the anchor decision is not.

### PRD-51 Stable hydration identity

**The gap.** This one is not on the public list, and it is the reason streaming cannot be built.

Hydration binds by position. Event ids (`data-fast-ev`), reactive text markers (`<!--fast:cN-->`)
and control-flow markers are counters, and the client re-runs the tree expecting the same sequence.
Any divergence in node count shifts every later id, and the layout, rendered last, absorbs the
drift. This already cost a day during PRD-46: a hydration parity test failed because module-level
counters never reset between renders.

**What it is.** Replace positional counters with identity derived from position in the component
tree rather than order of emission, so a chunk that arrives out of order still binds correctly.

**Why it comes before streaming.** Streaming sends HTML out of document order by construction. On
positional ids that is not a bug to fix later, it is a guarantee that hydration binds the wrong
handlers to the wrong elements, silently.

**Acceptance sketch.** Rendering the same tree twice produces identical ids with no counter reset.
Inserting a node early in the tree does not change the id of anything after it. The existing
hydration suites pass unchanged.

**Risk.** The highest-risk item here. Hydration is fragile, the failure mode is silent, and the
blast radius is every page. It deserves its own branch and a full browser sweep before merge.

**Size.** Large.

### PRD-52 Streaming SSR

**The gap.** A page renders in full before any of it is sent. A slow query holds the whole document.

**What it is.** Suspense-style boundaries that flush a shell immediately and stream each section as
its data resolves.

**Blocked on PRD-51.** Do not start this first.

**Acceptance sketch.** A page with a slow query sends its shell before the query resolves, measured
as time to first byte against time to complete. The streamed page hydrates correctly and the
resulting DOM is identical to the non-streamed render of the same page.

**Size.** Large.

### PRD-58 Hot replacement for a component that has only been hydrated

*Numbered last, placed here: it is grouped with PRD-51, the blocker it shares with PRD-52, rather than
in numeric sequence. It still has to settle before PRD-56, which is where the surface is frozen.*

**The gap.** Edit a nested component on a page you loaded fresh, without navigating to it
client-side first, and the page reloads instead of swapping. This was published in
`docs/README.md` during the documentation sync, and it had been true since PRD-46 shipped without
anyone writing it down.

**Why it happens.** `h()` skips instance registration while hydrating
(`packages/core/src/dom/h.ts`). That path builds no DOM and returns a fragment the caller discards,
so an instance recorded there would hold node boundaries that are not in the document, and a later
swap would replace detached nodes and report success while the screen never changed. With nothing
in the registry, `hmr/apply.ts` asks for a reload rather than claim a swap it did not make.
Refusing is correct; the gap is that there is nothing better to do.

Page components are already exempt. They never pass through `h()` at all, so PRD-46 registers them
at the outlet anchors instead, which is why the file people edit most often is hot either way.

**What it is.** SSR emits a boundary marker per component instance, and the client adopts the nodes
between a pair of markers as an instance at hydration time, the same adoption
`layout-outlet.ts` already does for pages.

**Why it is blocked on PRD-51.** Hydration binding is positional today: event ids, text markers and
control-flow markers are all counters, and the client re-runs the tree expecting the same sequence.
Adding comment nodes to the SSR output shifts every later id, which is the precise failure PRD-51
exists to remove. Attempting this first breaks hydration silently on every page.

**Acceptance sketch.** Load a page server-rendered, edit a nested component without navigating
first, and it swaps in place with signal values preserved and no navigation. Verified in a real
browser rather than happy-dom, because every defect in PRD-46 was. The existing hydration suites
pass unchanged. The line is deleted from `docs/README.md`, and the constraints section stops
carrying its qualifier.

**Size.** Medium, once PRD-51 has landed. Large if anyone tries it before.

### PRD-53 ISR on-demand invalidation

**The gap.** ISR expires by timer only. A page that is wrong stays wrong until its TTL runs out,
with no way to say "this one, now".

**What it is.** A `revalidate(path)` and a tag-based variant, wired to the tag bumping that
`@fast/cache` already has.

**Acceptance sketch.** Calling revalidate for a path causes the next request to regenerate rather
than serve the cached copy, without restarting the server. Tag invalidation reaches every page that
declared that tag.

**Size.** Small. The cache layer already has the primitive.

## Phase 3: readiness

### PRD-54 One database layer

Specified in [prd-54-one-database-layer](./prd-54-one-database-layer/prd.md), approved 2026-10-10.
The sketch here assumed Drizzle (`@fast/db`) would win. Running the user-test runbook showed the
opposite: every app, the scaffold, the CLI and Studio run on `@fast/core/server`, and only the docs
pointed at `@fast/db`. So `@fast/core/server` stays, `@fast/db` is removed, and the work adds
`fast db:new`, typed rows and docs that match the CLI. Done 2026-12-04 (typed rows shipped in PRD-162).

**Size.** Small, but breaking. Do it before publishing, never after.

### PRD-80 Fresh data after a change

Specified in [prd-80-fresh-data-after-a-change](./prd-80-fresh-data-after-a-change/prd.md),
approved 2026-10-10. Found by the user-test runbook: like an article, press Back, and the home list
shows the old count. Route data reloads on every navigation, `invalidate(key)` refreshes data
after a change, and `export const revalidate = false` opts a route out. Needs the route `loader` planned on `fix/route-queries`.

**Size.** Medium.

### PRD-55 Benchmark harness

**The gap.** There are no numbers. The comparison page says so explicitly, and says so because
inventing them would be worse.

**What it is.** A repeatable harness measuring the things the architecture claims: update cost
against binding count, hydration cost against tree size, cold start, client bundle size, and SSR
time per request. Results recorded per commit so a regression is visible.

**Why it should start early rather than late.** PRDs 47 through 52 all touch hot paths. Without a
baseline, a regression from streaming or from stable hydration ids is invisible until someone
complains.

**Acceptance sketch.** `bun run bench` produces comparable numbers on the same machine across
commits. A deliberate regression, introduced on purpose, shows up in the output.

**Size.** Medium.

**Delivered by PRD-79** (`prds/prd-79-benchmarks/`) as its `self` suite, alongside head-to-head
suites against other frameworks. No separate PRD-55 folder will exist.

### PRD-56 Public API and hygiene

**The gap.** Roughly fourteen underscore-prefixed internals are exported from the `@fast/core`
barrel and are public API in practice. `fast start` serves a stale build without warning.

**What it is.** Decide, for each underscore export, whether it is promoted with a real name, moved
behind a subpath that is documented as internal, or removed. Make `fast start` compare build output
against source timestamps and refuse or warn.

**Already done, in the cleanup:** the dead export is gone, and `INDEX.md` is generated from the
directories rather than maintained by hand. Both were on this PRD's original list.

**Why it has to come after the rest.** Publishing freezes this surface. Every PRD above adds or
changes exports, so doing this first means doing it twice.

**Acceptance sketch.** No underscore-prefixed export in the public barrel without a documented
reason. `fast start` on a stale build says so.

**Size.** Medium, mostly judgement rather than code.

### PRD-57 Publish to npm

**The gap.** The packages are not published, so a project only installs inside this monorepo. This
is the single largest barrier to anyone using Fast, including you.

**What it is.** An npm scope, a versioning and changelog policy, a release workflow in CI, and
`create-fast` producing a project that installs from the registry.

**The test that matters.** Scaffold into a directory outside the monorepo, install from the
registry, build and run. The earlier `create-fast` bug is the precedent: `@fast/cli` was declared
twice, the registry copy 404'd, and the whole install failed. Existing tests missed it because they
symlink packages by hand and never run a real install. Do not repeat that.

**Acceptance sketch.** A project created outside the monorepo installs, type-checks, dev-serves and
builds, in CI, on every release.

**Risk.** Irreversible in a way nothing else here is. An unpublish window is short and a bad major
version is permanent. Everything above should be done first.

**Size.** Medium.

## What stays open, deliberately

Two items are reclassified rather than closed. Both should move out of the gap list in the docs and
into a section about deliberate constraints.

**Bun-only.** Decided above. It is the thesis.

**Layout hot reload.** A component edit swaps in place with state preserved; editing a layout
reloads. Swapping a layout means rebuilding the `children` prop that carries the entire page
beneath it, and getting that wrong empties the screen. The reload is a correct answer, not a
missing feature. An edit that changes the number or order of `state()` calls also reloads, which is
the signature guard working as designed.

## Honest framing of the whole thing

Twelve PRDs, three of them large. This is months of work, not weeks, and the two riskiest items
(PRD-47 for security, PRD-51 for silent hydration failures) are the ones with the least room for a
quick fix if they go wrong. PRD-51 now blocks two things rather than one, which raises what a
mistake there costs.

The order above optimises for not building things twice. If the priority changes to showing
progress sooner, PRDs 53, 54 and 55 are each small, independent, and could land first without
disturbing anything else.
