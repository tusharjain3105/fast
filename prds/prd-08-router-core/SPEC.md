# PRD-08: Router Core — Fast.url

## Overview
`Fast.url` is a globally accessible reactive `store()` singleton that represents the current browser URL. All routing derives from this single reactive source. Navigation is a state mutation. Route params, query, and hash are computed signals derived from `Fast.url.href`.

## API Design

```ts
// Read current URL parts
Fast.url.href        // full URL string — reactive source of truth
Fast.url.pathname    // compute() derived from href
Fast.url.hash        // compute() derived from href
Fast.url.query       // compute() → parsed query object { key: string }
Fast.url.params      // compute() → matched route params { id: '123' }

// Navigation state
Fast.url.pending     // bool — true during route resolution
Fast.url.from        // previous href before navigation
Fast.url.to          // target href being navigated to
```

## Behaviour
- `Fast.url` is a module-level `store()` singleton — the same object is shared across the entire application
- On the client, initialized from `window.location.href` on startup; listens to `popstate` for browser back/forward
- On the server, initialized from the incoming request's URL per request (request-scoped, not a global singleton on server)
- `Fast.url.href` is the single writable field — all other fields are `compute()` derived signals
- Writing `Fast.url.href` triggers navigation: sets `pending: true`, resolves route, then calls `history.pushState`
- `Fast.url.params` requires the current active route pattern — populated by the router matching logic in PRD-09
- `Fast.url.pending` is `true` from the moment navigation begins until the new route's data resolves

## Constraints
- Only one navigation can be in-flight at a time — a new navigation cancels the pending one
- `Fast.url` on the server is never a global — it must be created per-request to avoid cross-request contamination
- TypeScript: `Fast.url.query` and `Fast.url.params` return `Record<string, string>` by default; generic overloads available
- Hash changes (`#section`) update `Fast.url.hash` reactively without triggering full route resolution

## Relationships
- store() from PRD-02 is the underlying primitive for `Fast.url`
- compute() from PRD-03 backs `pathname`, `hash`, `query`, and `params`
- File-based routing (PRD-09) populates `Fast.url.params` via pattern matching
- Layout/Outlet system (PRD-10) watches `Fast.url` to swap rendered pages
- SSR pipeline (PRD-11) initializes `Fast.url` from the server request context
