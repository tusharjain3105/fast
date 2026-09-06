# PRD - PRD-39: Routing in Production

**Type:** fix
**Services:** `@fast/cli`, `@fast/core`
**Approved:** 2026-09-04

## Overview

A built Fast app serves pages and nothing else: API routes, websockets and
request discrimination exist only under `fast dev`. This gives the production
server the same route table the dev server has, filled from the build manifest
rather than the filesystem, so a feature cannot land in one environment alone.

## Functional Requirements

1. `fast build` emits page routes, handler routes and websocket routes into the
   manifest.
2. Manifest paths are stored relative to the project root and resolved at boot,
   so a build made on one machine runs on another.
3. The manifest carries a version; a loader meeting an unrecognised version
   fails by name rather than on a missing field.
4. A route table built from a filesystem scan and one built from the equivalent
   manifest produce identical entries.
5. `fast start` dispatches page, handler and websocket routes from that table.
6. `getRequestType` discrimination applies in production exactly as in dev:
   a document request renders the page, anything else with a handler gets it.
7. A non-GET request with no matching handler returns 405 with `Allow` in
   production, not a rendered page.
8. A websocket upgrade reaches its `ws.ts` handlers in production.
9. `fast build` fails when the route scan found routes the manifest does not
   carry, rather than emitting a server that silently 404s.
10. Existing apps build and run with no source changes.

## Non-Functional Requirements

- **Correctness over convenience:** where dev and production could differ, they
  share an implementation rather than mirroring each other. Mirroring is how the
  current divergence happened.
- **Failure is loud:** a missing route table is a startup or build failure. The
  present behaviour, a 200 with the wrong content type, is the worst case.
- **Performance:** production resolves routes from a prebuilt table with no
  filesystem walk and no per-request module import.

## Implementation Plan

### Service: @fast/cli

1. Add `route-table.ts`: one `RouteTable` shape, built either from a scan or
   from a manifest.
2. `build.ts` emits handlers and sockets, with project-relative paths and a
   version field.
3. Assert at build time that the manifest covers everything the scan found.
4. Dispatch reads the table; the `isDev` gate moves off the dispatch and onto
   how the table is sourced.
5. Websocket routes come from the table in both environments.

### Service: @fast/core

6. `manifest-gen.ts` types gain handler and socket entries plus the version.

### Service: riffline

7. `e2e/production.spec.ts` runs the six behaviours against `fast start`.

## Testing Plan

### Unit (@fast/cli, strict TDD)

- A table built from a scan equals one built from the equivalent manifest. This
  is the property the whole design rests on.
- Manifest paths resolve against a project root; an absolute path in a manifest
  is rejected.
- An unrecognised manifest version fails with a message naming the version.
- The build assertion fires when a scanned route is missing from the manifest.

### Unit (@fast/core)

- Manifest generation includes a handler-only `.ts` module under `pages/api/`,
  which `scanPages` cannot see.
- Websocket routes appear with their paths.

### End-to-end against `fast start` (riffline)

The table from the solution note, as assertions: page renders; `GET /api/riffs`
returns JSON; `POST` reaches its handler; `fetch()` on a unified route gets JSON
rather than HTML; `PUT` returns 405 with `Allow`; a websocket upgrade succeeds.

### Regression

All four apps build and pass the bundle audit. Blog, website and riffline pass
their existing dev suites unchanged. `bun run check` exits 0.

## Success Criteria

- [ ] Every row of the solution note's table matches between dev and production
- [ ] A websocket upgrade works in a built app
- [ ] A build that would drop routes fails instead
- [ ] Manifests contain no absolute paths
- [ ] Production e2e runs in CI beside the dev suites
- [ ] All four apps unchanged; `bun run check` exits 0

## Out of Scope

- Typed server functions (PRD-40), which dispatch through this path
- A sanctioned isomorphic-loader pattern, recorded as the shape behind every
  bundle leak found this week and deferred deliberately
- Deployment adapters, edge runtimes, the standalone binary beyond not breaking it
- `apps/aura-home`'s bundle leak (F24)
