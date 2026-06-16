# PRD-35: Build Pipeline

## Overview

`bun fast build` produces an optimised production output: minified, content-hashed
client bundles; pre-rendered HTML for `static`/ISR routes; a single server bundle for
SSR routes; and an asset manifest mapping modules → hashed files for script/link
injection. `bun fast start` serves that output with zero build at runtime.

## Current Status (existing building blocks)

`renderStaticPage`/`buildStaticPages` exist (PRD-12) and the route manifest generator
exists (PRD-17, `router/manifest-gen.ts`). This PRD assembles them — plus a production
`Bun.build` and dev-code tree-shaking — into the `build`/`start` commands.

## Goals
- One command → deployable `dist/` (client + static + server + manifest)
- Long-cacheable, content-hashed client assets
- Static routes served as files (no SSR overhead); SSR routes rendered per request
- All dev-only code (HMR, error overlay, Studio) tree-shaken out

## Behaviour

### `bun fast build`
Scan routes. Client: `Bun.build` per-route entries, `splitting: true`, `minify: true`,
`target: "browser"`, `sourcemap: "external"`, Fast compiler plugin applied, dev-only
code stripped (HMR/overlay/Studio). Output to `dist/client/` with content-hashed names.

### Static pre-rendering
For each `render: "static"` (or auto-detected static) route, `renderToString()` with an
empty context → full HTML; inject hashed bundle `<script>` tags + `<script id="fast-state">`;
write `dist/static/{path}/index.html`.

### Server bundle
`Bun.build` `target: "bun"` over `server.ts` + `route.ts` handlers + SSR render fns into
`dist/server/index.js`, embedding the route manifest so it injects correct script tags
and serving `dist/client/` assets.

### Asset manifest
Parse build output into `dist/manifest.json`:
`Record<sourcePath, { file, css: string[], imports: string[] }>`. SSR reads it to inject
`<script>` and `<link rel="stylesheet">` tags for the current page.

### `bun fast start`
Verify `dist/` exists. Run `dist/server/index.js`. Serve `dist/static/` directly; serve
`dist/client/` with `Cache-Control: immutable, max-age=31536000`; SSR routes render per
request with manifest-injected tags.

## Constraints
- Production bundles contain no dev-only code (verified by a "no `Fast Studio`/HMR" build test)
- Content-hashed client filenames for cache-busting
- `bun fast start` performs zero build at runtime
- Static routes require no SSR middleware to serve

## Out of Scope
- CDN/edge deploy adapters; image optimisation
- ISR background regeneration runtime (PRD-12 ISR covers the primitive)

## Relationships
- `ssr/static.ts` (`buildStaticPages`), `router/manifest-gen.ts` (PRD-17)
- `packages/cli/src/index.ts` (`build`/`start` subcommands), `packages/compiler`
- Mirrors PRD-34's dev bundling for production
