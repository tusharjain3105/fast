# PRD-160 solution note

All four tasks pass (2026-11-22).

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

## Task 3: dev parity and frozen values, done 2026-11-22

Commits `5ebd98f0`, `b8d755e6`, after one review.

### What shipped

- `fast dev` resolves every undeclared page in the task 1 subprocess at startup (never in the dev
  server process), serves a page ssr while it is "resolving", and serves a static page from the dev
  page cache once resolved. The child reports each page's files; a watcher change forgets the pages
  that use the file, a `_layout`/`_middleware` or env change forgets every page, and any change during
  a running batch discards that batch's results. No resolution runs on the request path (pure page
  p50 0.33 ms before, 0.36 ms after, load about 11).
- `X-Fast-Render-Mode` carries the resolved mode, and in dev `X-Fast-Render-Mode-Source` and the trace
  meta's `data-mode-source` say `declared`, `auto` or `resolving`. The mini studio, Studio's Speed
  report and routes list and MCP `list_routes` show "static (auto)" or "ssr (auto)" with the reason.
- FR4: `Date.now()`, `new Date()`, `Math.random()` and `crypto.randomUUID()` called from app code
  during a static render warn once per page with `file:line`, in `fast build` and dev's terminal.
- `.fast/dev-render-modes.json` (temp file and rename, pid and start time) lets MCP in the Studio
  supervisor read dev's modes; a dead or reused pid falls back to the build record.

### Decided

PM, not asked (task 3 review): under `render.default: "auto"` the Speed report makes no render-mode
suggestion; under `"ssr"` undeclared pages get the old static suggestion and Apply writes the line.
Implementer proposals accepted: a resolving or just-edited page is served ssr, never its old mode;
frozen reads count only when the direct caller is app code.

### What running it found

- Dev cannot see edits inside `node_modules` or outside the project root: a stale static result there
  lasts until a restart (documented in task 4). Build always resolves fresh.
- Three tests now declare `renderMode = "ssr"` because they test per-request behaviour
  (`fast-update-notice`'s per-request nonce, `studio-live-server`, the fixture's
  `server-auth/login`, which counts layout runs per request).

## Task 4: docs and migration, done 2026-11-22

Commit `8aa8b0f4`.

### What shipped

- `docs/rendering/static-by-default.mdx` (the rules, the route table, dev display, frozen values,
  pure middleware, the off switch, the dev blind spot); `isr-ppr-static.mdx` no longer says the
  default is `"ssr"`; linked from the rendering, routing, CORS, context, Studio, config and env pages.
- `PRODUCT.md`: the static-by-default rules replace the old auto-detection list.
- `verify:scaffold` prints each build's route table and checks that the templates' `/` and `/about`
  are static and every other page (and every blog starter page) is ssr: 496 of 496 checks pass.

### What running it found

- No template or starter declared a `renderMode`, so nothing was removed. The base templates' `/` and
  `/about` changed from ssr to static; their About text now says "pre-rendered at build".
- Blog starter: every page stays ssr (`/` calls `fetch()`, `/drafts` and `/login` have loaders, `/new`
  imports `.server`, `/articles/[slug]` has params and a loader).
- Build cost: about 4 ms per undeclared page (task 2); the e2e fixture app's build went from about
  0.43 s to 0.83 s for 92 resolved pages.

## Follow-up: browser-only loads, 2026-11-26

Branch `fix/v040-followups` (after v0.4.0).

### What shipped

- The source check parses a file only when a load pattern matches, then skips a match that sits in a
  comment, inside an `on*` / `on:*` handler on a lowercase HTML element (JSX or `h()`), inside
  `onMount`, or inside a local unexported helper that only such handlers reach. Everything else still
  counts, including `on*` props on components (a component may call them while rendering) and source
  that fails to parse. False positives (ssr when static was safe) stay acceptable; false negatives do
  not, per "never wrong beats sometimes useful".
- Docs (`docs/rendering/static-by-default.mdx`) state the exception; `verify:scaffold` now expects the
  blog starter's `/about` to be static.

### What running it found

- The blog layout fetches the signed-in user in `onMount`, which held every blog page to ssr. Only
  `/about` becomes static: every other route has its own loader or `.server` import. `/` had blamed a
  `fetch()` inside a comment.
- Review ran 31 adversarial cases (aliases, shadowing, a helper passed to `onMount` and also called at
  top level, component handlers, `h()`, default exports): no false negative. One theoretical hole
  remains: a user-defined function named `h` that calls `props.onClick` during render (PM, not asked:
  accepted, Fast's own `h` never does).
- Same branch: `fast dev` prints "Server active" only after its `routes/` and `.fast/` watchers each
  see a probe dotfile (5 s fallback), because a macOS watcher is not live the moment it is created;
  sanitizer timing tests compare n vs 8 x n/8 by ratio instead of absolute ms.
