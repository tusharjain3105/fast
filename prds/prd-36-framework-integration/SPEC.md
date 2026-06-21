# PRD-36: Framework Integration

## Overview

The capstone PRD that proves the pieces work together end-to-end: full
**SSR → hydration → SPA** lifecycle with zero DOM churn, event listeners that survive
hydration, the complete fine-grained reactive cycle post-hydration, `bun create fast`
scaffolding, and a finalised public API export surface. This PRD is primarily
integration + end-to-end verification of PRDs 11/25/32/33/34/35.

## Goals
- Verified SSR→hydrate→interactive→SPA flow on a real fixture app
- Event handlers interactive immediately after hydration (TTI target < 100ms for the fixture)
- Fine-grained reactivity intact post-hydration (one state change → one DOM update)
- `bun create fast` yields a working app on first `bun fast dev`
- Clean, documented public API across `@fast/core`, `/server`, `/client`

## Behaviour

### End-to-end lifecycle
Fixture: layout + two pages with `state()` + an `<a>` link. `GET /` returns full SSR
HTML with `<script id="fast-state">`; client hydrates with zero console errors and no
node additions/removals (verified via MutationObserver); clicking the link does SPA
navigation (no reload, URL updates, `Outlet` swaps, layout stays mounted).

### Event survival
Counter button (`onClick` → `state++`) and text input (`onInput` → `state`) respond
immediately after hydration; measure DOMContentLoaded → first handler execution.

### Full reactive cycle post-hydration
`state(count)`, `compute(doubled)`, `store(user.name)`, `query(by Fast.url.params)`:
incrementing `count` updates count + doubled only; mutating `user.name` updates only the
name node; changing the URL param re-fetches `query()`. Verified with a MutationObserver
asserting one-change-one-node-update.

### `bun create fast`
The `create-fast` CLI generates `package.json` (deps `@fast/core`/`@fast/compiler`/
`@fast/cli`, scripts `dev`/`build`/`start`), `tsconfig.json`, `.oxlintrc.json`, `.oxfmtrc.json`, `server.ts`,
`pages/_layout.tsx`, `pages/page.tsx` (counter + link), `pages/about/page.tsx`. After
`bun install && bun fast dev`, the SSR+hydrated counter works.

### Public API exports
- `@fast/core`: `state, store, compute, query, form, Show, For, Switch, Match, ErrorBoundary, Portal, PortalTarget, Lazy, Dynamic, Outlet, Fast`
- `@fast/core/server`: `renderToString, createSession, createAuth, createDb`, `Fast.server` utils
- `@fast/core/client`: `hydrateApp, mountApp, live, channel, navigate`
- `package.json` `exports` map with browser/bun conditions for tree-shaking.

## Constraints
- Zero DOM churn on clean hydration (MutationObserver-verified)
- Server-only APIs must not bundle into client builds (import-audit test)
- Generated project runs with no manual fixup
- E2E uses a headless browser (Playwright config already present)

## Out of Scope
- Performance tuning beyond the fixture TTI target
- Multiple starter templates (one canonical scaffold)

## Relationships
- Integrates PRD-11 (SSR), 25 (routes), 32 (hydration), 33 (bootstrap), 34 (dev), 35 (build)
- `packages/create-fast`, `packages/core/src/{index,server,client}.ts`
- E2E via `playwright.config.ts`
