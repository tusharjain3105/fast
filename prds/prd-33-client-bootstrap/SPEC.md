# PRD-33: Client Bootstrap

## Overview

The client entry module is the auto-generated bridge that boots a Fast app in the
browser. It decides between **hydration** (SSR present) and **client mount** (SPA),
initialises the SPA router from `window.location`, intercepts same-origin link clicks
for client-side navigation, performs nav-type partial fetches, and installs global
error handling. After bootstrap, the app is fully interactive and navigations are
SPA-style with no full page reload.

## Current Status (already landed / existing)

`navigate()` and the reactive `url` store exist (PRD-08/09). `hydrate.ts` provides
the hydration pass (PRD-32). This PRD wires them into a single client entry and adds
SPA router init, link interception, nav-type fetch, and global error handling.

## Goals
- One generated entry that auto-selects hydrate vs mount
- SPA navigation: link clicks and back/forward without full reloads
- Nav-type fetch returns a JSON partial applied to the `Outlet`
- Uncaught errors recover via `ErrorBoundary` without a page reload

## API & Behaviour

### Entry selection
```ts
// generated client entry (per build/dev pipeline)
import { hydrateApp, mountApp } from "@fast/core/client";
import Page from "<matched-page>";

addEventListener("DOMContentLoaded", () => {
  document.getElementById("fast-state") ? hydrateApp(Page) : mountApp(Page);
});
```
- `hydrateApp(Page)` — restore state, run `Page` in hydration mode, attach handlers/bindings (PRD-32).
- `mountApp(Page)` — run `Page` normally, append to `#app` (or `body`).

### SPA router init — `initRouter()`
Set `Fast.url.href` from `window.location`; register a `popstate` listener; register a
delegated `click` listener that intercepts same-origin `<a>` clicks and calls
`navigate()`. Skip `target="_blank"`, `download`, and external/cross-origin links.

### Client navigation — `navigate(href)`
`pending = true; to = href` → resolve route from the manifest → run `guard` (redirect
recurses) → dynamically import the page chunk → swap `Outlet` content → `history.pushState`
→ update `href`, `pending = false`.

### Nav-type fetch
For SSR routes, fetch with `X-Fast-Nav: 1`; server returns
`{ html, head: { title, meta }, state }`. Update `document.title`, restore the new
page's `state`, parse `html` via `DOMParser`, swap the `Outlet`, and hydrate the new
content. (Server side delivered by PRD-25's dual-response GET.)

### Global error handling
Register `window.onerror` / `onunhandledrejection`; route caught errors to the nearest
`ErrorBoundary` or a root fallback (minimal error screen + Reload). A boundary catch
preserves the rest of the app. Dev mode logs full stack with component stack.

## Constraints
- Correct path (hydrate vs mount) chosen purely by presence of `#fast-state`
- SPA navigation never triggers a full document load for same-origin routes
- Error recovery must not require a full page reload
- Client-only APIs (`hydrateApp`/`mountApp`/`navigate`) live under `@fast/core/client`

## Out of Scope
- View transitions / animations; scroll restoration polish
- Prefetch heuristics (PRD-17 prefetch already exists; this only consumes it)

## Relationships
- `packages/core/src/router/url.ts` (`navigate`, `url`), router manifest (PRD-17)
- PRD-32 (`hydrateApp`), PRD-25 (nav-type JSON partial), PRD-34/35 (entry generation)
