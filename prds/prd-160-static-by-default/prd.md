# PRD - PRD-160: A page that does not need the request is static, without saying so

**Type:** feature
**Services:** `@fast/core` (request and data read tracking), `@fast/cli` (`fast build`, `fast start`, `fast dev`, Studio), docs
**Depends on:** PRD-103 (static, ISR and PPR pages hydrate), PRD-105 (request reads recorded during a cache fill)
**Approved:** 2026-11-22. The direction is the user's (2026-10-12: "pages and components are static by default; a part becomes dynamic only where its code needs the request"); the user asked on 2026-11-22 to "resolve rendering mode properly". The rows below marked PM were decided by the PM, not asked.

## Overview

A page that reads nothing from the request is still rendered on every request. The default render
mode is hardcoded as `"ssr"` in five places (`packages/cli/src/index.ts:1821` and `:6804`,
`packages/cli/src/studio/routes.ts:78`, `packages/cli/src/studio/mcp-tools.ts:113`,
`packages/core/src/devtools/mini/index.ts:940`), and `fast build` pre-renders only routes that
declare `export const renderMode = "static"` (`prerenderStaticRoutes`,
`packages/cli/src/build.ts:442`). A user's layout with a nav menu built from a config file, and a
page with no data, are both served as SSR (user report, 2026-11-22).

The pieces to do better already exist:

- **PRD-105** wraps the request and the server context during a cache fill and records every
  per-user read: any header, cookies, the session, the user, a `Fast.server` field a middleware
  added (`packages/core/src/ssr/request-reads.ts`). Today it only decides whether a fill may be
  cached, never which mode a page gets.
- **Studio's Speed report** suggests a mode from the source (`suggestRenderMode`,
  `packages/cli/src/studio/speed.ts:80`): it refuses when the page, a layout or a local import
  loads data (`LOADS_DATA`, `speed.ts:64`). It only suggests; the developer still writes the line.
- **PRD-103** made static pages hydrate, so a static page is as interactive as an SSR one.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Default mode | A page with no `export const renderMode` is resolved automatically: static when it is provably safe, SSR otherwise. The resolved mode and the reason are shown everywhere a mode is shown (user direction 2026-10-12, user 2026-11-22) | Keep `"ssr"` as the default and only suggest |
| What "provably safe" means | Both must hold: (1) a tracked render of the page and its layouts reads nothing from the request (PRD-105's tracker, extended to route params, the query string and `url` beyond the path), and (2) the page, its layouts and their local imports load no data: no `loader` export, no `query()`, `rpc()`, `fetch`, `Fast.server`, `.server` import or `createDb` read, found by the tracked render and by the source check Studio already uses. "Never wrong beats sometimes useful" (PM, not asked) | Runtime tracking alone (misses I/O a render did not happen to run); source check alone (misses dynamic reads) |
| Pages that load data | Stay SSR until the data cache PRD (roadmap step 4) can prove their data fresh. The reason names the loader or call and its `file:line` (PM, not asked) | Freeze the data at build time (stale data, against "cache only what Fast can prove fresh") |
| Routes with params (`[id]`) | Stay SSR unless the route exports `params()` (the existing static-paths export, `docs/rendering/isr-ppr-static.mdx`), in which case each listed path is resolved like any other page; otherwise the reason says "has params" (PM, not asked) | Render each param on first request (that is ISR, an explicit mode) |
| `Date`, `Math.random()`, `crypto.randomUUID()` read during a static render | The page stays static and the value is frozen at build; `fast dev` and the build report warn once per page with `file:line` and point at setting `renderMode = "ssr"` (PM default from the 2026-10-12 report; `ssr()` and `csr()` come with roadmap step 5) | Make such pages SSR automatically (too broad: a footer year would cost every page) |
| Where detection runs | `fast build` resolves every page and pre-renders the static ones; `fast start` serves them from the build. `fast dev` resolves the same way per page and re-resolves when the page, a layout or an import changes, so dev and build agree (PM, not asked) | Build only (dev would show SSR for pages that ship static) |
| Middleware above a page | Never executed to resolve a mode (side effects, hangs). A page under any `_middleware.ts` is SSR ("middleware runs per request", with the file), unless every middleware above it is a pure Fast factory (`cors()`, `compose()` of pure ones, marked by Fast) or exports `export const pure = true`. Its source still goes through the load check (PM, not asked, 2026-11-22, task 1 review) | Run it with a stub `next()` and record reads (task 1's first version) |
| Code the source check cannot read | Modules of the page, layouts and middleware are imported inside the tracked scope, so I/O at import time is recorded; local imports are followed through tsconfig paths and aliases with no depth cap; an import of a known database, cache or network client (`bun:sqlite`, `Bun.sql`, `Bun.redis`, `pg`, `postgres`, `mysql2`, `ioredis`, `redis`, `mongodb`, `@prisma/client`, `drizzle-orm`, `kysely`, `axios`, `undici`, `node:http`, `node:https`, `node:net`, `@fast/cache`, `@fast/session`, `@fast/auth`) makes the page SSR. Other packages are not blocked wholesale. Files read at build (`readFileSync`, `Bun.file`) are frozen like `Date` and documented (PM, not asked, 2026-11-22, task 1 review) | Any bare package import is SSR (would make almost every app SSR) |
| `preference()` read during render | Makes the page SSR ("reads preference" with `file:line`): a static page would show the default text to a visitor with a stored preference until hydration. Attribute and CSS-selector preferences stay flash-free through PRD-144's head script, but a layout that renders a preference value makes every page under it SSR (PM, not asked, 2026-11-22, task 2 review) | Static with the default rendered (task 2's first version) |
| Explicit modes | `export const renderMode = "ssr" \| "static" \| "isr" \| "ppr"` always wins. An explicit `"static"` on a page that reads the request keeps PRD-105's behaviour (not cached, dev warning) | Auto overrides explicit when it disagrees |
| Off switch | `fast.config.ts`: `render: { default: "ssr" }` restores the old default for every page; `"auto"` is the default. A page opts out with `export const renderMode = "ssr"` (PM, not asked; Fast's "nothing forced" rule) | No switch |
| Reporting | `fast build` prints a route table with each page's mode, `auto` or `declared`, and the reason when auto chose SSR. `X-Fast-Render-Mode` in dev carries the resolved mode. Studio's Speed report and the mini studio show the resolved mode and the blocking read with `file:line` instead of a suggestion to paste (PM, not asked) | Build report only |
| Components that ship no JS | Out of scope: roadmap step 6's "static components ship no JS" is a compiler feature and its own PRD | In this PRD |

## The shape

Nothing to write. A page with no data and no request reads is static:

```tsx
// routes/about.tsx: pre-rendered by fast build, served from memory
export default function About() {
  return <h1>About us</h1>;
}
```

```text
$ fast build
  Route            Mode     Why
  /                static   auto
  /about           static   auto
  /dashboard       ssr      auto: reads cookie "session" (routes/_middleware.ts:12)
  /posts/[slug]    ssr      auto: has params, loader (routes/posts/[slug].tsx:4)
  /admin           ssr      declared
```

To keep the old behaviour:

```ts
// fast.config.ts
export default { render: { default: "ssr" } };
```

## Functional requirements

**FR1 Resolve a page's mode.** For a page with no declared `renderMode`, Fast resolves `static` or
`ssr` with a reason. Static requires that a tracked render of the page with its layouts records no
request read and no data load, and that the source check of the page, its layouts and their local
imports (transitively, as `localImportSources` does) finds no data load. A page under a
`_middleware.ts` that reads the request, or under a guard, is SSR. A page with route params is SSR unless it exports `params()`, in which case each listed path is resolved and pre-rendered on its own.
The reason is the first blocking read or load with its `file:line` when known.

**FR2 Build and serve.** `fast build` resolves every page and pre-renders the static ones through
the existing static path (same output, same caching headers, hydration as PRD-103). `fast start`
serves them as it serves declared static pages. The build prints the route table above.
`render.default: "ssr"` in `fast.config.ts` restores the old default and is validated like the
other config keys.

**FR3 Dev parity.** `fast dev` serves each page in its resolved mode and re-resolves when the page,
a layout or a local import changes. `X-Fast-Render-Mode` and the mini studio show the resolved mode;
the mini studio's Speed tab and Studio's Speed report show "static (auto)" or "ssr (auto)" with the
reason and `file:line`, replacing the paste-this-line suggestion for undeclared pages.

**FR4 Frozen values.** During a static render (build or dev), reading `Date.now()`, `new Date()`
without arguments, `Math.random()` or `crypto.randomUUID()` warns once per page with `file:line`:
the value is frozen at build; declare `renderMode = "ssr"` for a per-request value.

**FR5 Everything that names a mode agrees.** Studio's routes list, the MCP `list_routes` tool, the
mini studio and the build report all read the resolved mode from one resolver; the hardcoded
`?? "ssr"` defaults are gone.

## Non-functional requirements

- **Safe.** No page that reads the request or loads data is ever served static by auto. Tested with
  a fixture page for each kind of read and load.
- **Build time.** Resolution adds at most one tracked render per undeclared page to `fast build`;
  a page already rendered for pre-rendering is not rendered twice.
- **Dev cost.** Resolution in `fast dev` is cached per page and invalidated by the file watcher; an
  unchanged page is not re-resolved per request.

## Testing

- Core: the tracker records route params, query and `url` reads; data loads (`loader`, `query()`,
  `rpc()`, `fetch`, `createDb` reads, `Fast.server`) are recorded during a tracked render.
- CLI: the resolver on fixture pages (pure page, page reading a cookie, header, session, query,
  params; page with a loader, a query, an rpc, a fetch, a `.server` import; a layout that reads the
  request; a middleware that reads the request; a `Date` read); `render.default: "ssr"`; declared
  modes win; the build route table; `fast start` serves auto-static pages from the build.
- E2E: the fixture app's pure pages are static in `fast start` (`X-Fast-Cache` or the static path's
  headers) and hydrate; a page reading a cookie stays SSR; dev and start agree on every fixture
  page; the mini studio shows the resolved mode.
- `verify:scaffold`: every create-fast combination builds, and its pages resolve as expected.

## Migration

- `docs/rendering/*.mdx`: the default is auto, with the rules, the route table and the off switch.
- `PRODUCT.md` rendering section.
- create-fast templates and starters: drop `export const renderMode = "static"` where auto now does
  it (keep it where a page documents the mode on purpose).
- `prds/ROADMAP-launch.md`: rendering direction, step 3 done with this PRD; step 6 split into
  "static pages" (this PRD) and "static components ship no JS".
- The Fast Field Guide's rendering entries.

## Out of scope

- The data cache and revalidation (roadmap step 4), so pages that load data stay SSR here.
- `ssr(expr)` and `csr(expr)` (roadmap step 5).
- Static components that ship no JS (roadmap step 6, its own PRD).
- Auto ISR or PPR: auto chooses only between static and SSR.

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-11-22 | Task 1 review: executing middleware at resolve time runs side effects and can hang; aliases, deep imports, module-level loads and raw database clients slip past | Middleware is never executed (pure opt-in); imports run in the tracked scope; known I/O packages force SSR; no depth cap (PM, not asked) | Decisions |
| 2026-11-22 | Task 2 review: a page rendering a `preference()` value became static and showed the default on first paint | `preference()` reads block static (PM, not asked) | Decisions |
