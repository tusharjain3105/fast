# PRD-161 solution note

## Task 1: the map and the types, done 2026-11-22

Commits `8b2174a7`, `d6cccfe1`, after one review.

### What shipped

- `routeKeySegment` (`packages/core/src/router/segments.ts`) and the scanner's keys
  (`scanner.ts`): camelCase per file segment (any run of non-alphanumerics splits words, case kept,
  a leading digit kept), groups and `_` files skipped, a param segment's key is its name, `export const
  path` sets the value and the file sets the key. A file beside a folder with the same key is that
  folder's `index`. Two files giving one key for different URLs refuse with both named; a name with no
  letter or digit refuses.
- `.fast/routes.d.ts` declares `routes` under `FastRegister`: nested readonly objects, static values as
  literal strings, param routes as `_RouteFn<pattern>`; before the first generation `routes` is typed
  loosely. The `routes` binding throws until task 2.

### Decided

PM, not asked (task 1 review): a file beside a same-named folder is the folder's `index` (refusing
it broke 4 tests and common layouts). Implementer proposals accepted: case kept as written; a page
plus a handler for one URL share one key; param values must be strings; static values are the raw
routed path, not percent-encoded.

### What running it found

- `__proto__` cannot be produced (`_` splits words); `constructor`, `toString` and `hasOwnProperty` can,
  so task 2 builds the runtime object without a prototype.
- Adding `blogs/[slug].tsx` beside `blogs.tsx` turns `routes.blogs` from a string into a folder; typed
  code is told, untyped JS would stringify the object.

## Task 2: runtime, done 2026-11-22

Commit `294a482d`, after one review.

### What shipped

- `routes` is a read-only Proxy over a null-prototype table with frozen folders. Param routes encode
  each segment, refuse a missing or empty param naming the route, and append `query` (through
  `URLSearchParams`) and `hash`. Reading it before a map is installed throws a clear error; `then`
  and symbol reads stay inert.
- Browser: the map is written into core's `routes-object.ts` slot as dev serves it and as a client
  build plugin bundles it; the slot is read only by a `/* @__PURE__ */` call, so an app that never
  imports `routes` ships no map (blog starter: 401 B map, not shipped; e2e fixture app: 4.5 kB, shipped).
  `fast build` prints the map size and whether it shipped.
- Server: dev and the build install the map from the scan; a built server installs it from
  `.fast/dist/routes-install.ts`, imported first by `manifest.ts`; the render-mode subprocess gets it
  in its request. Dev pushes `routes:<json>` over HMR when route files change.
- `routes: { typedObject: false }` writes no `routes` type and ships no map; reading `routes` throws
  naming the switch.

### What running it found

- A route is a param route when its id contains `[` (same test for the type and the runtime).
- Known limits: a third-party package prebundled in dev that reads `routes` gets its own core copy
  without the map; `env.ts` runs before the map is installed in a built server, so it cannot read
  `routes` at top level.
