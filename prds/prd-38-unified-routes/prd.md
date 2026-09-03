# PRD - PRD-38: Unified Route Files + Request Discrimination

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler`, `@fast/cli`
**Approved:** 2026-09-04

## Overview

A route in Fast is currently two files with two hard-coded names: `page.tsx`
renders HTML, `route.ts` serves JSON. This replaces filename matching with
export-based classification, so one file can serve both audiences at one URL,
under any filename. `page.tsx` and `route.ts` become the two degenerate cases of
the new rule and keep working untouched.

Co-locating a handler beside a page puts the handler's imports into the browser
bundle, so the compiler learns to strip method exports from client builds and
the bundler learns to stub `*.server.ts` modules. Request discrimination moves
from `Accept` sniffing, which misclassifies a bare `fetch()` as a document
request, to `Sec-Fetch-Dest`.

## Functional Requirements

1. A module under `pages/` exporting `default` is registered as a page route.
2. A module under `pages/` exporting any of `GET`, `POST`, `PUT`, `PATCH`,
   `DELETE`, `HEAD`, `OPTIONS` registers a handler for that method at its path.
3. A module exporting both serves one URL to both audiences, discriminated per
   request.
4. Classification is by export, not filename: `pages/explore.tsx`,
   `pages/explore/index.tsx` and `pages/explore/page.tsx` are equivalent, and
   `route.ts` carries no special meaning beyond having no default export.
5. Path mapping is unchanged: `[id]` maps to `:id`, `[...slug]` to `*`, and the
   filenames `page`, `index` and `route` contribute no segment.
6. `getRequestType(request)` returns `nav` when `X-Fast-Nav: 1` is set;
   otherwise `html` when `Sec-Fetch-Dest` is `document`; otherwise `api` when
   `Sec-Fetch-Dest` is present and any other value; otherwise `api` when
   `Accept` contains `application/json`; otherwise `html`.
7. A GET to a path with both a page and a GET handler renders the page for
   `html`, returns the nav partial for `nav`, and invokes the handler for `api`.
8. A non-GET request to a path with a matching handler always invokes the
   handler, regardless of headers.
9. A non-GET request to a path with a page but no matching handler returns 405
   with an `Allow` header listing the methods that do exist.
10. Two files resolving to the same route path abort startup with an error
    naming both file paths.
11. A module that throws at import time aborts startup with an error naming the
    file. It must not silently remove other routes from the table.
12. Client builds omit method exports from page modules; the default export and
    all page code are byte-identical to the unstripped output.
13. An import resolving to `*.server.ts` (or `.server.tsx`/`.server.js`) is
    replaced with a stub in client builds and left untouched on the server.
14. Calling into a stubbed `*.server.ts` module from the browser throws an error
    naming the module.
15. Render-mode auto-detection analyses the stripped page source, so a
    `Fast.server` reference inside a handler does not change the page's mode.
16. A file named `*.server.*` directly under `pages/` is rejected at startup as
    ambiguous.
17. Existing `page.tsx` + `route.ts` projects run unchanged with no edits.

## Non-Functional Requirements

- **Performance:** classification imports each `pages/` module once at startup.
  Route-table construction must stay under 250 ms for a 100-route project, and
  must not add per-request import cost in production.
- **Security:** the bundle split is a security boundary, not an optimisation. A
  `*.server.ts` module must never appear in client output, and the build fails
  rather than emitting one. Secrets read at module scope in a server module must
  not reach the browser even if the strip misses an export.
- **Reliability:** a malformed route module fails loudly at startup with the
  file path, replacing the current silent `catch(() => [])` that empties the
  entire handler table.
- **Compatibility:** additive. No existing file moves, no export is removed, and
  the four apps in this repo must pass their suites untouched.

## Implementation Plan

### Service: @fast/core

1. Rewrite `getRequestType` for `Sec-Fetch-Dest` with `Accept` fallback.
2. Replace `scanPages` + `scanRouteHandlers` with `scanRoutes`, importing each
   candidate and classifying by export. Keep the old names as thin wrappers so
   nothing outside the router breaks mid-change.
3. Extend `RouteConfig` so one entry carries an optional page and a method map.
4. Add route-collision and import-failure detection with file-naming errors.
5. Add `stubs/server-module.ts`.

### Service: @fast/compiler

6. Add `stripServerExports(source)`: delete method-export declarations by span,
   leaving everything else untouched.
7. Expose it through the compiler's public surface for the CLI to call.

### Service: @fast/cli

8. Resolve `*.server.*` to the stub in the dev importmap and in the module
   server; add the matching plugin to the production client build.
9. Apply `stripServerExports` when serving a page module to the browser and when
   building the client bundle. Never on the server path.
10. Dispatch by classification: page, handler, or both by request type; 405 with
    `Allow` for an unmatched method.
11. Feed `detectRenderMode` the stripped source.

### Service: riffline (proof)

12. Convert one route to the unified shape as the end-to-end proof.

## Testing Plan

### Unit Tests (@fast/core)

- `getRequestType`: `Sec-Fetch-Dest: document` yields `html`; `empty` yields
  `api`; header absent with `Accept: application/json` yields `api`; header
  absent with `Accept: */*` yields `html`; `X-Fast-Nav: 1` yields `nav` and
  outranks both.
- Classification: default only, methods only, both, neither, and a `.ts` file
  with methods.
- Equivalence of `explore.tsx`, `explore/index.tsx`, `explore/page.tsx`.
- Collision between two files on one path raises, naming both.
- A module that throws at import raises, naming the file, and does not empty the
  table.
- A `*.server.ts` directly under `pages/` is rejected.
- The server-module stub throws with the module name.

### Unit Tests (@fast/compiler)

- `stripServerExports` handles `export const GET = ...`,
  `export function GET() {}`, `export async function GET() {}`,
  `export { GET }`, `export { handler as POST }`, and several methods in one
  file.
- The default export and page code are byte-identical after stripping.
- A file with no method exports is returned unchanged.
- A local named `GET` that is not exported survives.

### Unit Tests (@fast/cli)

- `*.server.ts` resolves to the stub in the client build and to the real path on
  the server.
- `detectRenderMode` receives stripped source: a page that is `static` stays
  `static` when its handler references `Fast.server.session`.

### End-to-End (riffline)

- A browser navigation to the unified route renders HTML.
- `fetch()` with no `Accept` header returns JSON.
- `curl` with no `Sec-Fetch-*` headers renders HTML.
- `POST` to the unified route invokes the handler.
- `PUT` to a route with no `PUT` returns 405 with `Allow`.
- **The client bundle for the unified page contains no reference to the database
  module.** This is the assertion that proves the split; the others pass with a
  leak.

### Regression

- `apps/blog`, `apps/website` (fixture suite) and `apps/riffline` e2e suites
  pass with no source changes, evidencing the compatibility claim.

## Success Criteria

- [ ] One file serving both a page and handlers works end to end
- [ ] `Sec-Fetch-Dest` discrimination correct for all six header combinations
- [ ] Client bundle for a unified page contains no server-module reference
- [ ] Route collisions and import failures abort startup naming the file
- [ ] All four existing apps pass their suites with zero source edits
- [ ] `bun run check` exits 0
- [ ] DOCS.md routing section describes exports rather than filenames

## Out of Scope

- Typed server functions (PRD-39, reuses this bundle split)
- Full import-graph dead-code elimination
- Deprecating or removing `route.ts`
- `export const Page` as an alias for `export default`. Default only; exporting
  `Page` with no default is a startup error naming the file.
- A `config` object export. Page config already exists as flat named exports
  (`renderMode`, `revalidate`, `title`, `navigation`, `pprPatchDelay`) and
  handlers join them. Uppercase method names cannot collide with camelCase
  config names.
- Changes to `_layout.tsx`, nested layouts, or middleware
