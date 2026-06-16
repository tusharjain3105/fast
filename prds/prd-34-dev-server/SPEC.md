# PRD-34: Dev Server

## Overview

`bun fast dev` runs the local development server: an Elysia app serving SSR for page
routes plus `route.ts` API handlers, with on-the-fly client bundling, file watching
with incremental rebuilds, HMR via SSE, a dev HTML shell (client + HMR scripts +
source maps), and a full-screen error overlay. It prints the app URL on startup.

## Current Status (already landed)

The client-runtime commit landed a substantial portion of this in `packages/cli/src/index.ts`:
the dev command bundles client code with `Bun.build`, resolves `@fast/db`/`@fast/auth`
and `node:`/`bun:` stubs, rewrites relative imports for the browser, and renders SSR
HTML. This SPEC formalises the **complete** dev server; the remaining gaps to reconcile
against the current CLI are: file watcher + incremental rebuild, the HMR SSE channel,
the dev error overlay, and source-map serving.

## Goals
- Zero-config `bun fast dev` → working SSR + hydrated app
- Fast feedback: file change → incremental rebuild → browser reload
- Debuggable: source maps to original `.tsx`; readable error overlay
- Dev-only concerns never leak into production builds

## Behaviour

### `bun fast dev`
Register the `dev` subcommand; resolve project root + `pages/`. Start Elysia with all
routes (page SSR + `route.ts` API). On a page GET, `renderToString()` and return full
HTML with embedded client `<script>` tags. Serve built client bundles under `/_fast/`.

### Dev bundling pipeline — `buildClientDev(routes)`
`Bun.build`: per-route generated client entries, `splitting: true`, `target: "browser"`,
`format: "esm"`, `jsxImportSource: "@fast/core"`, with the Fast compiler plugin
(`packages/compiler`) wrapping reactive expressions in `compute()`. Output to a temp dir,
served at `/_fast/`.

### File watcher + incremental rebuild
Watch `pages/`, `src/`, `db/` for `.ts/.tsx/.css`. On change, use the dependency graph
to rebuild only affected client chunks + SSR modules, update the in-memory cache, and
emit a `reload` event on the `/_fast/hmr` SSE stream with the changed module path.

### Dev HTML shell
Inject `<script src="/_fast/client.js" type="module">` and
`<script src="/_fast/hmr-client.js" type="module">` (connects to `/_fast/hmr`).
Enable source maps; inject `performance.mark('fast:hydrated')` timing.

### Error overlay
SSR error → HTML page with message, source-mapped stack, `file:line` links. Client
error → full-screen overlay div with formatted details, `vscode://file/{path}:{line}`
links, and a Dismiss button.

## Constraints
- App and Studio (PRD-28) must not contend for the same port
- HMR must rebuild only affected modules (incremental), not the whole app
- Source maps map to original `.tsx`
- Error overlay/HMR client are dev-only (excluded from production per PRD-35)

## Out of Scope
- Production build/serve (PRD-35); Studio panels (PRD-28)
- HMR state preservation across edits (full module/page reload is acceptable v1)

## Relationships
- `packages/cli/src/index.ts` (dev command — partially landed)
- `packages/compiler` (build plugin), `ssr/render.ts`, PRD-25 (route handlers)
- PRD-33 (client entry consumed by the shell), PRD-26 (`live()`/SSE for HMR)
