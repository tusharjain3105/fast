# PRD-09: File-based + Config Routing

## Overview
Fast supports both config-based route registration and file-based auto-discovery (`pages/` directory). File-based routing generates a config automatically. Routes support dynamic params (`[id]` → `:id`), catch-all (`[...slug]`), nested routes, and guards. Elysia is the preferred server adapter.

## API Design

```ts
// Config-based
const routes = [
  { path: '/', page: HomePage, layout: RootLayout },
  { path: '/users/:id', page: UserPage, guard: authGuard },
  { path: '/blog/[...slug]', page: BlogPage, render: 'isr', revalidate: 60 },
]

// File-based (auto-generated from pages/)
// pages/index.tsx        → /
// pages/users/[id].tsx   → /users/:id
// pages/blog/[...slug].tsx → /blog/*

// Guard
async function authGuard(ctx) {
  if (!ctx.session) return redirect('/login')
}
```

## File Structure Conventions
- `pages/index.tsx` → `/`
- `pages/about.tsx` → `/about`
- `pages/users/[id].tsx` → `/users/:id`
- `pages/users/[id]/posts/[postId].tsx` → `/users/:id/posts/:postId`
- `pages/blog/[...slug].tsx` → `/blog/*` (catch-all)
- `pages/_layout.tsx` → layout wrapping all sibling and child routes
- `pages/users/_layout.tsx` → layout for `/users/**` routes only

## Behaviour
- File-based scanning happens at build time; output is a static route config array
- Dynamic segments `[param]` are converted to `:param` for pattern matching
- Catch-all `[...slug]` captures remaining path segments as an array
- Guards are async functions; returning `redirect(url)` stops navigation and redirects
- Route config `render` field accepts: `'static'`, `'isr'`, `'ppr'`, `'ssr'` (see PRD-12)
- Elysia adapter registers each route as a GET handler at startup

## Constraints
- File-based routing requires all page files to export a default function component
- Nested `_layout.tsx` files must export a default component accepting `children` prop
- Guards run on both server (SSR) and client (SPA navigation); client-side redirect mutates `Fast.url`
- Route config is immutable after startup — no dynamic route registration at runtime

## Relationships
- `Fast.url` (PRD-08) provides the current pathname that routes are matched against
- Layout/Outlet system (PRD-10) uses the route config to determine which layout and page to render
- SSR pipeline (PRD-11) uses Elysia adapter to serve HTML responses
- Rendering modes (PRD-12) are configured per-route via the `render` field
