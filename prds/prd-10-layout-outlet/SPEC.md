# PRD-10: Layout + Outlet System

## Overview
Layouts wrap pages and persist across navigation within their route group. `<Outlet>` is a reactive special component that watches `Fast.url` and swaps only the matched child component. Native `<a>` tags are intercepted by the compiler to enable SPA navigation with prefetch support.

## API Design

```tsx
// Root layout — wraps all pages
function RootLayout({ children }) {
  return (
    <html>
      <body>
        <Nav />
        <Outlet />  {/* reactive — swaps page without re-rendering RootLayout */}
      </body>
    </html>
  )
}

// Nested layout — wraps /dashboard/** routes
function DashboardLayout({ children }) {
  return (
    <aside><Sidebar /></aside>
    <main><Outlet /></main>
  )
}

// Compiler-intercepted <a> tags
<a href="/about" prefetch priority>About</a>
<a href="/users/1" data-active="class-name">User</a>
```

## Behaviour
- `<Outlet>` subscribes to `Fast.url.pathname` and re-renders only the matched page component for the current route depth
- Layout components are mounted once and never re-executed; only the `<Outlet>` subtree changes
- Three navigation scenarios:
  1. Same-route param change (`/users/1` → `/users/2`): `Fast.url.params` signal updates, page component updates via signal bindings only
  2. Same-layout page change (`/about` → `/contact`): `<Outlet>` in `RootLayout` unmounts `/about` page, mounts `/contact` page
  3. Different layout (`/dashboard` → `/about`): root Outlet unmounts entire `DashboardLayout` subtree, mounts `AboutPage` directly
- Compiler intercepts `<a href="...">` and prevents default, calls `navigate(href)` instead
- `prefetch` attribute triggers route prefetch on hover; `priority` prefetches immediately on page load
- `data-active="cls"` applies the class when `Fast.url.pathname` matches the `href`

## Constraints
- `<Outlet>` at root depth renders the matched top-level layout or page; nested `<Outlet>` renders the next depth match
- Layout persistence means layout `onMount` fires once; it does NOT re-fire on child page navigation
- `<a>` interception only applies to same-origin hrefs; external links are left as native
- `<Outlet>` produces no wrapper DOM element — it inserts matched content as adjacent DOM nodes

## Relationships
- `Fast.url` (PRD-08) is the reactive source `<Outlet>` subscribes to
- Route config (PRD-09) provides the layout/page mapping `<Outlet>` uses to resolve components
- SSR pipeline (PRD-11) renders the layout tree server-side; `<Outlet>` renders synchronously during SSR
- Progress bar integration uses `Fast.url.pending` (PRD-08) available in any layout component
