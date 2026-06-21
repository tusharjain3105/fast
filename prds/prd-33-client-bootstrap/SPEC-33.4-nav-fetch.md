# PRD-33.4 — Opt-in nav-fetch (server-driven partial navigation)

## Goal
Let a page opt into **server-driven** client navigation: on SPA nav to that page,
the client fetches a server-rendered partial instead of re-running the page in the
browser. Enables pages with **server-only data** (direct DB reads, secrets) to be
reached without a full reload. The **layout persists** either way (Outlet only swaps
the inner region) — this only changes how the inner content is produced.

Default navigation stays **client-reactive** (instant, no round-trip). nav-fetch is
strictly opt-in, so existing pages and the passing reactive-nav E2E tests are
unaffected.

## Opt-in API
A page declares server-driven navigation via a module export (mirrors `renderMode`):

```ts
// pages/product/[id]/page.tsx
export const navigation = "server"; // "client" (default) | "server"
export const title = (params) => `Product ${params.id}`; // optional: string | (params) => string
export default function ProductPage(props) { /* may read server-only data */ }
```

`registerRoutes` entries carry a `serverNav: boolean` flag so the client Outlet knows
which routes to nav-fetch.

## Server side (dev + prod request handler)
When `getRequestType(request) === "nav"` (header `X-Fast-Nav: 1`) **and** the matched
route is `navigation === "server"`:

- Render **only the page** (not the layout) via `renderToString(() => Page(params))`
  — this is the inner-Outlet content, wrapped in its `<!--outlet-N-…-->` markers.
- Respond `Response.json({ html, head: { title }, state })`:
  - `html`: the page's server-rendered HTML (with `data-fast-ev` / `fast:` markers).
  - `head.title`: resolved from the page's `title` export (optional).
  - `state`: the `fast-state` registry from this render (reactive-text values).

Non-server-nav routes ignore `X-Fast-Nav` and return the normal full HTML (the client
won't request a partial for them).

## Client side
`navFetch(href)` already exists. New: apply the partial.

1. Outlet detects the target route is `serverNav` → instead of `page(params)`, calls
   `await navFetch(href)`.
2. Apply: set `document.title` from `head.title`; seed hydration state via
   `_setHydrationData(state)`.
3. Insert `html` into the inner Outlet region (between its anchors), replacing the old
   content. Parse with the DOM (template element).
4. **Hydrate the partial**: run the page component in hydrating mode scoped to the
   inserted container (reset registries → `Page(params)` → attach events / reactive
   text to the inserted DOM). A scoped `_hydratePartial(container, factory)` in
   `hydrate.ts`.
5. Graceful fallback: if the fetch fails, fall back to the client re-render path so
   navigation never dead-ends.

The Outlet's `update()` becomes able to run an async branch for server-nav routes;
the layout (depth-0) still no-ops on same-layout nav, so it never re-renders.

## Tests
- Unit: server returns JSON partial for `X-Fast-Nav` on a server-nav route; shape
  `{ html, head, state }`. Client apply: title set, state restored, container swapped,
  events wired.
- E2E: a `navigation = "server"` page reached via link click → no full reload, inner
  content swaps (served by the server), layout state persists, title updates.

## Out of scope
- Caching/prefetch of partials (PRD-17 prefetch can layer on later).
- View transitions / scroll restoration.
- Streaming partials.
