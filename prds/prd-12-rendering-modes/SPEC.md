# PRD-12: Rendering Modes

## Overview
Fast supports four rendering modes per route: `static` (SSG), `isr` (ISR with revalidation), `ppr` (static shell + dynamic holes), `ssr` (full server render per request). Mode can be declared explicitly or auto-detected by the compiler based on reactive dependency analysis.

## API Design

```ts
// Explicit declaration in route config
{ path: '/about', page: About, render: 'static' }
{ path: '/blog/:slug', page: Blog, render: 'isr', revalidate: 3600 }
{ path: '/dashboard', page: Dashboard, render: 'ssr' }
{ path: '/product/:id', page: Product, render: 'ppr' }

// PPR — mark dynamic holes inside a page
function ProductPage() {
  return (
    <div>
      <h1>{product.name}</h1>       {/* static shell */}
      <Dynamic fallback={<Spinner />}>
        <Reviews />                  {/* dynamic hole — filled at request time */}
      </Dynamic>
    </div>
  )
}

// Auto-detection (compiler infers from dependencies)
// No session/auth deps → static
// Param-based deps only → isr
// Auth/session deps → ssr
```

## Behaviour
- `static`: page rendered once at build time per param set (requires `params()` export for dynamic routes); output is a static HTML file
- `isr`: static HTML served from CDN; background regeneration triggered after `revalidate` seconds; no request ever blocked waiting for regeneration
- `ppr`: static shell (everything outside `<Dynamic>`) pre-rendered at build; `<Dynamic>` holes rendered at request time and streamed to client
- `ssr`: full `renderToString()` on every request; no caching at framework level
- Auto-detection: compiler walks reactive dependency chain per page; routes with no dependencies → `static`; param-only deps → `isr`; `Fast.server.session`/cookie deps → `ssr`

## Constraints
- `static` mode pages cannot use `Fast.server` context at render time (no per-request data)
- `isr` requires an ISR-capable CDN or edge runtime (Cloudflare Workers, Vercel Edge, etc.)
- `ppr` static shell must be fully deterministic — no auth or session data in the shell
- `<Dynamic>` is only valid inside `ppr` mode pages; using it in `ssr`/`static` is a no-op (renders normally)
- Auto-detection is conservative — if analysis is ambiguous, it defaults to `ssr`

## Relationships
- SSR pipeline (PRD-11) `renderToString()` is the engine for `ssr` and `ppr` modes
- File-based routing (PRD-09) reads `render` field from route config or uses auto-detected mode
- `Fast.server` (PRD-11) context is only available in `ssr` and `ppr` dynamic holes
- Elysia adapter (PRD-09) applies CDN cache headers based on the route's render mode
