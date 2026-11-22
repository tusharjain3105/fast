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
