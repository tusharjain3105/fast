# Solution Note - PRD-38: Unified Route Files + Request Discrimination

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler`, `@fast/cli`
**Date:** 2026-09-03

## Problem Statement

A route is currently two files with two hard-coded names. `pages/explore/page.tsx`
renders HTML; `pages/explore/route.ts` serves JSON. The scanner matches those
filenames literally, so nothing else is discoverable.

Measured against the running dev server before writing this:

- **Filename freedom already exists for pages.** `convertSegment` maps `page`
  and `index` to an empty segment and passes every other filename through, so
  `pages/explore.tsx` already serves `/explore`. Verified: a probe file with
  only a default export rendered at `/explore` with no configuration.
- **Dual-response already exists** (PRD-25): one URL serves SSR HTML, a JSON
  nav partial, or a JSON API response by request type.
- **Co-location does not work.** `scanRouteHandlers` matches files literally
  named `route.ts` or `route.js`, so `export const GET` inside a `.tsx` page
  file is ignored. The probe exported both; `Accept: application/json` still
  returned HTML. Handlers must also be `.ts` today, never `.tsx`.

Two further problems surfaced while measuring.

**The discriminator reads the wrong header.** `getRequestType` infers "browser"
from `Accept`. Real Chrome, measured against a scratch server:

| Request | `Accept` | `Sec-Fetch-Dest` |
|---|---|---|
| Address-bar navigation | `text/html,application/xhtml+xml,...` | `document` |
| `fetch("/explore")` | `*/*` | `empty` |
| `fetch(url, { headers: { Accept: "application/json" } })` | `application/json` | `empty` |

The classifier falls through to `html` unless `Accept` contains
`application/json`, so a bare `fetch()` from the app's own client code receives
an HTML document. This is latent today only because API routes live under
`/api/*` where no page competes for the URL. Unifying the file makes every such
route header-sensitive: Riffline's `pages/_ui/api.ts` sets `Content-Type` but
not `Accept`, so all 14 of its call sites would start receiving HTML.

**Co-location drags server code into the browser bundle.** `page.tsx` and
`route.ts` are separate modules today and only the page enters the client build.
Put `GET` in the page file and its imports (database, session secret, argon2)
follow it into the browser. This is not hypothetical: building Riffline hit it
twice, as `db._db.run is not a function` and as `Bun.password` executing at
module scope in the browser. It is the reason Next.js needs `"use server"` plus
a compiler pass rather than a naming convention.

## Proposed Solution

### 1. Classify modules by their exports, not their filename

Replace the two filename-matched scans with one scan that imports each candidate
module under `pages/` and classifies it:

| Exports | Registered as |
|---|---|
| `default` or `Page` | page route |
| `GET`/`POST`/`PUT`/`PATCH`/`DELETE`/`HEAD`/`OPTIONS` | handler routes |
| both | one URL serving both, discriminated per request |

`page.tsx` and `route.ts` keep working unchanged, because they are just the two
degenerate cases of this rule: a module with only a default export, and a module
with only method exports. **No existing app has to move a file.**

### 2. Discriminate on `Sec-Fetch-Dest`, with `Accept` as fallback

```
GET /explore
  Sec-Fetch-Dest: document       -> render the page
  Sec-Fetch-Dest: <anything else> -> GET handler
  header absent (curl, server-to-server, older clients)
      Accept: application/json   -> GET handler
      otherwise                  -> render the page

POST / PUT / PATCH / DELETE / HEAD / OPTIONS -> always the handler
```

`X-Fast-Nav: 1` keeps its existing precedence over everything.

Only GET is ambiguous: there is no HTML rendering path for the other methods, so
the rule is smaller than it first appears.

### 3. Strip server exports from the client build, marked by `.server.ts`

Two mechanisms, both reusing machinery that already exists:

- **Strip.** `@fast/compiler` removes `GET`/`POST`/etc. export declarations from
  a module when compiling it for the browser. The compiler already parses these
  files with oxc-parser and patches spans with MagicString, so this is a span
  deletion against an AST it already has.
- **Stub.** Any import resolving to `*.server.ts` is replaced with a stub in the
  client build. `_nodeStubPlugin` already does exactly this for `bun:sqlite` and
  the node builtins; this adds one filter. The dev server's importmap gets the
  matching entry.

The stub is what makes this safe rather than clever. Stripping the export alone
would leave the import statement behind; stubbing the module means that even a
missed strip cannot ship a database driver to the browser. A `.server.ts` module
reached from the browser throws with a message naming the file, so the mistake
is loud at the first call rather than silent until production.

### Why this approach

The alternative to the marker convention is a full dead-code pass: strip the
exports, then walk the import graph and drop everything reachable only from
them. That is correct in the general case and needs no naming rule, but it has
to handle side-effectful imports, re-exports and helpers shared between the page
and the handler. The marker gets most of the safety for a fraction of the work,
and it is explicit at the call site: a reader of `pages/explore.tsx` can see
which imports are server-only without consulting the bundler.

`Sec-Fetch-Dest` was chosen over asking callers to set `Accept` because it is
sent automatically and answers precisely the question being asked. Asking every
caller to opt in would mean the framework's own client helper has to remember,
and any third-party consumer that forgets gets HTML.

## Scope

### In Scope

- Export-based route classification, replacing filename matching
- One file serving both a page and handlers at the same URL
- `Sec-Fetch-Dest` discrimination in `getRequestType`, `Accept` retained as fallback
- Compiler pass stripping method exports from client builds
- `*.server.ts` stubbing in both the dev server and `fast build`
- Startup error when two files claim the same route path
- Docs: routing section rewritten around exports rather than filenames

### Out of Scope

- **Typed server functions.** Follows as PRD-39 and reuses this bundle split.
  This PRD does not make `post("/api/auth/signup", ...)` type-safe; the URL
  stays a string and the body stays unchecked.
- Full import-graph dead-code elimination (the marker covers the need)
- `route.ts` deprecation. It keeps working; nothing is removed.
- Nested layouts, middleware, or any change to `_layout.tsx`
- Streaming or partial-prerender changes

## Files & Components Affected

| File/Module | Change Type | Reason |
|---|---|---|
| `packages/core/src/router/scanner.ts` | Modify | Merge `scanPages` + `scanRouteHandlers` into one export-classified scan; `scanPages` becomes async because classification requires importing the module |
| `packages/core/src/server/request-type.ts` | Modify | `Sec-Fetch-Dest` first, `Accept` as fallback |
| `packages/core/src/router/routes.ts` | Modify | A route may now carry both a page and handlers |
| `packages/compiler/src/index.ts` | Modify | `stripServerExports` transform for client builds |
| `packages/cli/src/index.ts` | Modify | Dispatch by the new classification; `.server.ts` in the importmap; apply the strip when serving page modules |
| `packages/cli/src/build.ts` | Modify | `.server.ts` stub plugin in the production client build |
| `packages/core/src/stubs/server-module.ts` | Add | The stub a `.server.ts` resolves to in the browser |
| `DOCS.md` | Modify | Routing section: exports, not filenames |

## Edge Cases & Risks

- **`scanPages` becoming async is the largest blast radius.** It is currently a
  synchronous static scan that never imports anything; classification requires
  importing every candidate at startup. That changes startup cost, error
  behaviour (a module that throws on import now breaks the scan), and the
  existing tests in `packages/core/tests/router/scanner.test.ts`.
- **Related, already recorded:** `scanRouteHandlers(...).catch(() => [])` in the
  dev server means one module that throws at import time empties the whole
  handler list silently. Unifying the scans makes that failure mode cover pages
  too, so this PRD must fix the swallow and report the offending file.
- **Route collisions.** `pages/explore.tsx` and `pages/explore/index.tsx` both
  resolve to `/explore`. Fail at startup naming both files rather than picking
  a silent winner.
- **Changing the discriminator changes shipped behaviour.** Any existing caller
  relying on `Accept: */*` reaching a page still does, since the fallback keeps
  that path. But a caller relying on `Accept: */*` from a browser `fetch()`
  reaching a page will now get the handler. Riffline is the only app with both
  exports on one URL, so blast radius is small, but it needs an e2e assertion.
- **HEAD and OPTIONS.** A page route answering HEAD should not run the page
  render; it needs the handler or a synthesised response.
- **The strip must not run server-side.** SSR imports the real module. Applying
  the transform on the server path would delete the handlers entirely.
- **`.server.ts` inside `pages/`.** A file named `pages/explore.server.ts` is
  ambiguous: route module or server-only helper? Reserve the suffix for helpers
  and reject it under `pages/`.
- **Existing `route.ts` files that import client code** would now be classified
  by the same rule. Behaviour is unchanged, but the tests should pin it.

## Dependencies

- No new packages. `oxc-parser` and `magic-string` are already compiler
  dependencies; the stub plugin extends the existing `_nodeStubPlugin` pattern.
- No database or env changes.
- Ordering: this lands before PRD-39 (typed server functions), which reuses the
  bundle split rather than rebuilding it.

## Testing Strategy

**`@fast/core` (unit, strict TDD).**
Scanner classification for each export shape, including a module with both and a
module with neither. `getRequestType` against the three header sets measured
above plus the header-absent fallbacks and `X-Fast-Nav` precedence. Route
collision detection. Method dispatch for non-GET.

**`@fast/compiler` (unit, strict TDD).**
`stripServerExports` against every export form the codebase actually uses:
`export const GET = ...`, `export function GET() {}`, `export async function`,
`export { GET }`, and a re-export. Assert the default export and page code
survive byte-identical, and that a file with no method exports is unchanged.

**`@fast/cli` (unit).**
`.server.ts` resolves to the stub in the client build and to the real module on
the server.

**End-to-end (Riffline).**
Convert one route to the unified shape and assert: a browser navigation renders
HTML, `fetch()` with no `Accept` returns JSON, `curl` with no `Sec-Fetch-*`
still renders HTML, and the client bundle for that page contains no reference to
the database module. The last assertion is the one that proves the bundle split;
the rest would pass with a leak.

**Regression.**
All four apps must keep working untouched, since the claim is that this is a
generalisation rather than a migration. Blog, website and aura-home e2e suites
are the evidence.

## Open Questions

1. Should `export const Page` be supported as an alias for `export default`, as
   the original proposal suggested? It adds a second way to say one thing. My
   inclination is default-only, with a clear startup error if someone exports
   `Page` and no default.
2. Should a route file be allowed to export a `config` object (render mode,
   revalidate) alongside handlers, or does that stay in `page.tsx` conventions?
3. `pages/api/` currently has no page files at all. Once filenames are free,
   should the docs recommend flattening `pages/api/riffs/route.ts` to
   `pages/api/riffs.ts`, or leave directory-per-route as the convention for
   anything with dynamic segments?
