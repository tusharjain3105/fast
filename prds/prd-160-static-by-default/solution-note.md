# PRD-160 solution note

Written as each task lands.

## Task 1: resolve a page's mode, done 2026-11-22

Commits `6372b15f`, `522dc9cc`, `b538e82b`, `0ffb53e7` on `feat/prd-160-static-by-default`, after
three reviews.

### What shipped

- `resolveRenderMode`, `resolveRenderModes` (one result per `params()` path) and
  `resolveRenderModeBatch` in `packages/cli/src/resolve-render-mode.ts`, returning
  `{ mode, source: "declared" | "auto", reason?, at? }`; `cachedRenderMode` answers callers that
  cannot render (Studio lists, MCP) and replaces the hardcoded `?? "ssr"` defaults.
- Order: declared mode; a guard; route params without `params()`; a `loader` export; the source
  check (moved out of Studio into `source-loads.ts`) over the page, its layouts, the middleware
  above it and their local imports, through tsconfig paths and aliases, with no depth cap; known
  database, cache and network packages; then a strict tracked import and render.
- PRD-105's tracker gained a strict mode (`request.url`, query and `url` reads beyond the path) and
  records data loads: `query()`, `rpc()`, `fetch`, `createDb` reads, `Fast.server`. Each record
  carries an app-relative `file:line` from the stack when the read happens in app code.
- Resolution runs in a short-lived Bun subprocess (`render-mode-child.ts`, `render-mode-engine.ts`)
  that imports and renders with fresh module state and reports JSON lines; the parent enforces a
  hard 10 s per page (kill, ssr "render timed out", resume in a new child).
- Middleware is never executed: a page under any `_middleware.ts` is ssr unless every middleware
  above it is pure (`cors()`, `compose()` of pure ones, or `export const pure = true`).

### Decided

PM, not asked (2026-11-22, see Decisions and Review log): middleware never run; imports tracked
and aliases followed; known I/O packages force ssr while other packages (es-toolkit) do not;
resolution in a subprocess. Implementer proposals accepted: fixed params never block; `request.url`
counts as a read, `url.pathname` does not; an unknown `renderMode` value is declared ssr; render
failures give ssr "render failed: ..." with paths scrubbed.

### What running it found

- In-process re-imports (deleting `require.cache` entries) duplicated app singletons and re-ran
  top-level side effects; the subprocess removed the problem and made the timeout a hard kill.
- Bun runs an imported module outside the importer's async context, so reads during imports are
  taken without context: they can only push a page to ssr, never to static.
- A dynamic `import(variable)` is invisible to the source graph; a load in such a module is caught
  only if the tracked render runs the import.
- Cost: about 17 to 26 ms per page on the blog starter (every page stops at the source or loader
  check), about 5 ms per page for pure JSX pages that render, child start-up included.
- The blog starter resolves every page to ssr with a correct reason (the home page's layout calls
  `fetch()`).

## Task 2: build and serve, done 2026-11-22

Commits `74dd7f43`, `046e5a45`, after one review.

### What shipped

- `fast build` resolves every undeclared page in one batch and pre-renders the static ones through
  the existing static path. The resolver's tracked render is the pre-render (one render per page);
  the child's per-process inline mark is swapped for the build's. An auto-static page's file is
  byte-identical to a declared static twin apart from its chunk name.
- The build prints the route table (route, mode, why) and writes `.fast/dist/render-modes.json`,
  with per-path results for `params()` pages; `fast start`, `cachedRenderMode`, Studio, MCP and
  `X-Fast-Render-Mode` read it. A path whose pre-render was skipped is recorded as ssr.
- `render: { default: "auto" | "ssr" }` in `fast.config.ts`, validated; `"ssr"` runs no resolution.
- Fixed on the way: a pre-rendered page with `navigation = "server"` answered a navigation with the
  HTML file instead of a partial (already wrong for declared static pages).

### Decided

- PM, not asked (task 2 review): a `preference()` read during the tracked render makes the page ssr,
  so a stored preference is never replaced by the default on first paint.
- Implementer proposals accepted: the route column shows the file's pattern, one row per
  `params()` path when they differ; long reasons show their first sentence; undeclared pages under
  `render.default: "ssr"` show that as the reason; a bad computed `titleTemplate` under an
  auto-static page fails the build, as for declared static pages.

### What running it found

- Twelve test fixtures and the bench's `fast/routes/ssr.tsx` were plain pages testing ssr
  mechanisms; they now declare `renderMode = "ssr"` (otherwise the bench would compare a static file
  against other frameworks' SSR).
- Build time on the e2e fixture app: about 0.43 s before, 0.83 s after (92 pages resolved in about
  385 ms, 71 pre-rendered). The blog starter's pages all stay ssr (fetch, loaders, `.server`
  imports).
- The pre-commit hook's timing tests (`studio-build-checks`, some `create-fast`) fail under load 15
  to 20 from other sessions and pass alone; commit when load is below about 8.
