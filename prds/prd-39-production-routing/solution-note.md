# Solution Note - PRD-39: Routing in Production

**Type:** fix
**Services:** `@fast/cli`, `@fast/core`
**Date:** 2026-09-04

## Problem Statement

A built Fast app serves pages and nothing else. API routes, websockets and
request discrimination all exist only under `fast dev`.

Measured against `fast start` on a built Riffline, with the dev behaviour
beside it:

| Request | `fast dev` | `fast start` |
|---|---|---|
| `GET /discover` (page) | 200 HTML | 200 HTML |
| `GET /api/riffs` | 200 JSON | **404** |
| `POST /api/auth/login` | 200 JSON | **404** |
| `GET /hashtags` from `fetch()` | JSON | **HTML** |
| `PUT /hashtags` | 405 with `Allow` | **200 HTML** |
| WebSocket upgrade at `/live` | upgrade | **404** |

Riffline in production cannot sign anyone in, accept a riff, record a reaction
or open a socket. It is a static rendering of whatever the server produced.

Two of those rows are worse than the 404s. A `fetch()` for JSON and a `PUT` to
a route with no `PUT` handler both return **200 with an HTML body**. A caller
gets a document where it expected data, and a client that checks `res.ok`
believes it succeeded.

### Why it happens

Three separate places assume the filesystem is present and the command is `dev`.

`packages/cli/src/index.ts` gates the whole route-handler dispatch behind
`if (isDev)`. It calls `scanRoutes(pagesDir)`, which walks `pages/` and imports
each module: there is no `pages/` directory next to a built server, so the
production path could not use it even if the gate were removed.

`const wsRoutes = isDev ? scanWebSockets(pagesDir) : []` leaves the websocket
table empty in production by construction.

`packages/cli/src/build.ts` mentions neither. The build emits a manifest of
**page routes only**: `pages/api/**` never appears, because `scanPages` matches
`.tsx` and those modules are `.ts`.

### A second defect in the same area

The generated manifest embeds absolute paths from the build machine:

```ts
import * as Route0 from "/Users/justmac/projects/.../apps/riffline/pages/page.tsx";
```

A build produced in CI and run in a container resolves none of them. This has
not been noticed for the same reason as everything else here: nothing ran a
built app until this week.

## Proposed Solution

### 1. One route table, two ways of filling it

The dispatch logic written for PRD-38 is correct and stays. What changes is
where its table comes from:

- **dev** builds it by walking `pages/` and importing each module, as now;
- **production** reads it from the manifest, which the build now emits.

Both produce the same `ScannedRouteEntry[]` shape, so the dispatch, the
discrimination and the 405 path have exactly one implementation and cannot
drift. Today they have one implementation that only one environment reaches,
which is the same thing dressed as a feature.

### 2. The manifest carries what the server needs

`fast build` emits page routes, handler routes and websocket routes, keyed by
path, with the handlers imported statically so the bundler includes them.
Paths are stored relative to the project root and resolved at boot.

### 3. An empty route table is a startup failure, not a 404

If the manifest has no handlers but the source tree has `route.ts` files, that
is a build that silently dropped them. The server says so and refuses to start
rather than answering 404 for the rest of its life.

### 4. Request discrimination applies in both environments

`getRequestType` is already pure and already tested. It moves out from behind
the `isDev` gate along with the dispatch, which is what turns the two silent
rows in the table above into correct answers.

### Why this approach

The alternative is to keep two dispatch paths and make the production one
mirror the dev one. That is how the current divergence happened: the dev path
grew dual-response GET, then `Sec-Fetch-Dest`, then 405, and the production path
grew none of them because nothing exercised it. One table filled two ways is
the only shape where a feature cannot land in dev alone.

## Scope

### In Scope

- Manifest carries handler and websocket routes with project-relative paths
- Production dispatch reads the manifest; dev keeps its filesystem scan
- `getRequestType`, dual-response GET, 405 with `Allow`, OPTIONS: both environments
- Websocket upgrade handling in production, reusing `augmentWs` and `safeInvoke`
- Startup validation: a manifest missing routes the source has is fatal
- An e2e suite that runs against `fast start`, not just `fast dev`

### Out of Scope

- **Typed server functions.** Now PRD-40. It dispatches through this path, so
  it waits for it.
- Deployment targets, adapters, edge runtimes
- The standalone binary (`--compile`), beyond not breaking it
- `apps/aura-home`'s bundle leak (F24), which is app work

### Deliberately deferred, and worth a decision

Every leak found this week had one shape: a module that must run on both sides,
statically importing something that must not. Riffline, blog and aura-home each
invented their own isomorphic loader and each leaked. A sanctioned pattern
belongs in the framework, but it is a design question of its own and folding it
in here would make this PRD two PRDs. Recorded so it is chosen rather than
forgotten.

## Files & Components Affected

| File/Module | Change | Reason |
|---|---|---|
| `packages/cli/src/build.ts` | Modify | Emit handler and websocket routes; relative paths |
| `packages/cli/src/index.ts` | Modify | Dispatch from the manifest when not dev; ungate discrimination and websockets |
| `packages/cli/src/route-table.ts` | Add | Builds the table from a scan or a manifest, one shape |
| `packages/core/src/router/manifest-gen.ts` | Modify | Manifest type gains handlers and sockets |
| `packages/core/src/router/scanner.ts` | Modify | `scanRoutes` result reshaped for reuse by the manifest builder |
| `apps/riffline/e2e/production.spec.ts` | Add | The suite that would have caught all of this |

## Edge Cases & Risks

- **The manifest is generated code.** Its shape changing breaks any app built
  with an older CLI. The loader should reject an unrecognised manifest version
  with a message naming the fix, rather than failing on a missing field.
- **Handler modules are imported statically now.** A handler with a module-scope
  side effect runs at server boot rather than first request. Riffline's do not,
  but this is a behaviour change worth stating.
- **Absolute-to-relative paths** change the manifest for every existing app, so
  the two changes have to land together.
- **`pages/api/**` is invisible to `scanPages`** because it matches `.tsx` only.
  The manifest builder must use `scanRoutes`, not `scanPages`, or handler-only
  directories keep disappearing.
- **Websockets in production need Bun's `server.upgrade`,** which is only
  reachable from the fetch handler. The dev path already does this; the risk is
  the production server being constructed differently.
- **Startup validation could be wrong in a legitimate case**: an app deployed
  without its source tree cannot compare manifest against filesystem. The check
  runs only when the source is present.
- **`fast start` currently serves from `.fast/dist`.** Nothing verifies the build
  is current, so a stale build serves silently. Out of scope, but adjacent, and
  it is how this PRD's own e2e could pass against yesterday's bundle.

## Dependencies

- No new packages.
- Builds on PRD-38's dispatch, discrimination and `scanRoutes`.
- PRD-40 (typed server functions) depends on this.

## Testing Strategy

**`@fast/cli` (unit, strict TDD).** The table builder produces identical entries
from a filesystem scan and from the equivalent manifest, which is the property
the whole design rests on. Manifest paths resolve relative to a project root.
An unrecognised manifest version is rejected by name.

**`@fast/core` (unit).** Manifest generation includes handler and websocket
routes; a handler-only `.ts` module under `pages/api/` appears.

**End-to-end against `fast start` (riffline).** The table at the top of this
note, as assertions: page renders, `GET /api/riffs` returns JSON, `POST` reaches
its handler, `fetch()` on a unified route gets JSON rather than HTML, `PUT`
returns 405 with `Allow`, and a websocket upgrade succeeds. This suite is the
deliverable that keeps production from rotting again, so it runs in CI beside
the dev suite rather than on request.

**Regression.** All four apps build; blog, website and riffline pass their
existing dev suites unchanged.

## Open Questions

1. Should `fast start` refuse to run against a build older than the source, or
   only warn? Refusing is safer and would have saved time this week; it also
   makes the command fail on a machine with no source, so it likely needs to be
   conditional on the source being present.
2. Do websocket routes belong in the same manifest as HTTP routes, or their own?
   One table is simpler; separate tables make it obvious that an upgrade is not
   an ordinary request.
3. Should the startup check compare manifest against filesystem at all, or is
   "the build emits what the scan found" a build-time assertion instead? The
   build-time version is stricter and needs no runtime source tree.

## Regression run (task 13)

Run on 2026-09-26 from a fresh worktree off `main`, so no state left behind by
an earlier run could hide anything.

### Which four apps

The PRD was written when `apps/` held riffline, blog, website and aura-home.
aura-home has since been deleted (its ORM leak, F24), and `apps/playground`
arrived. The four are therefore blog, riffline, website and playground. The
e2e fixture app under `tests/e2e/` was built as well, as a fifth.

### Builds and bundle audit

| App | Pages | Build | Bundle audit |
|---|---|---|---|
| blog | 5 | pass | pass |
| riffline | 9 | pass | pass |
| website | 16 | pass | pass |
| playground | 4 | pass | pass |
| tests/e2e fixture | - | pass | pass |

The build also runs the manifest completeness check from task 8, so each pass
means the manifest carried every scanned route. A built blog answered by hand:
page 200 HTML, `GET /api/articles` 200 JSON, `PUT` 405 with `Allow: GET, POST`.

### E2E suites

| Suite | Result |
|---|---|
| Framework fixture (root config) | 34 passed |
| Blog (dev) | 14 passed |
| Riffline (dev) | 56 passed |
| Riffline (production) | 13 passed |

`bun run test:e2e` ran all four back to back, green, starting from a checkout
with no fixture links and no blog database. `bun run check` exits 0;
`bun run test` is 1877 pass, 15 skip, 0 fail. The skips are the Redis half of
the cache adapter contract, which needs a Redis server.

### What the first run found

Two suites failed on the first run, both for the same reason: Playwright starts
`webServer` before `globalSetup`, and both suites assumed the reverse. They had
passed before only because an earlier run had left its state behind, which a
fresh checkout, and CI, never has.

- **Framework fixture: 34 of 34 failed with 500.** Its global setup symlinked
  `@fast/*` into the fixture's `node_modules`. The dev server had already
  booted without them, Bun cached the failed `@fast/core` lookup, and every
  route failed for the whole run. The links are now made when the config
  loads. The SSR plugin's `onResolve` for `@fast/core` does not rescue this: a
  Bun runtime plugin does not see a bare specifier Bun cannot resolve itself.
- **Blog: 10 of 14 failed with `disk I/O error`.** Its global setup deleted
  `app.db`. Since server functions landed (2efb4b1), the dev server imports
  every `.server` module at boot, `articles.server.ts` opens the database, and
  the unlink left the server writing to a deleted inode. Riffline hit and fixed
  the same thing earlier. The blog now migrates and reseeds in place.

Reseeding in place exposed a framework bug: `fast db:seed --reset` cleared the
rows but not `sqlite_sequence`, so ids continued from the deleted rows and the
blog's seeded comment on article 1 pointed at nothing on a second run. Fixed in
`@fast/cli` with a failing test first.

No app source changed. The blog edit is its e2e global setup; pages, db and
seed are untouched.
