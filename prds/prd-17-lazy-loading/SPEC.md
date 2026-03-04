# PRD-17: Lazy Loading + Code Splitting

## Overview

Fast provides a lazy() wrapper for dynamic imports and a `<Lazy>` special component that shows a fallback during chunk loading. Route-level code splitting is automatic — every route is a separate chunk. The `<a>` tag with a `prefetch` attribute preloads route chunks on hover/focus.

## Goals

- Reduce initial bundle size by deferring non-critical code until needed
- Provide a developer-friendly API that mirrors familiar patterns (React.lazy)
- Enable automatic route-level splitting with zero configuration
- Improve perceived performance via prefetching on user intent signals
- Eliminate filesystem overhead in production via a static route manifest

## API Surface

### lazy()

```ts
const MyComponent = lazy(() => import('./MyComponent'))
```

- Accepts a dynamic import function
- Returns a lazy component descriptor (not a real component until resolved)
- Used as input to `<Lazy component={MyComponent} />`

### \<Lazy />

```tsx
<Lazy component={MyComponent} fallback={<Spinner />} />
```

- Fetches the chunk on mount
- Shows `fallback` during load
- Swaps to the real component reactively when chunk resolves
- Internally uses `query()` over the dynamic import promise

### Automatic Route Splitting

- Each route's page component is a dynamic import in generated config
- Bun splits each route into a separate chunk at build time
- No developer configuration required

### Prefetch on `<a>`

```tsx
<a href="/about" prefetch>About</a>
```

- On `pointerenter` or `focus`, begins fetching the route chunk
- By click time the chunk is already cached in memory
- Works with both `lazy()` components and raw dynamic imports

### Production Route Manifest

- Build step generates `route-manifest.ts`
- Contains static imports replacing dynamic filesystem scans
- Zero filesystem overhead at runtime in production

## Constraints

- `lazy()` must be usable outside of routes (arbitrary component splitting)
- `<Lazy>` must handle errors gracefully (error boundary fallback)
- Prefetch must not issue duplicate network requests
- Route manifest generation must be idempotent

## Out of Scope

- Server-side lazy loading (SSR always renders synchronously)
- Lazy loading of non-component resources (images, fonts)
