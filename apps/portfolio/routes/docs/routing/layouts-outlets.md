---
title: "Layouts and outlets"
---

# Layouts and outlets

`_layout.tsx` wraps every route below it. A layout renders its page through the `children` prop: put `{children}` where the page goes. Fast passes the router's Outlet in as `children`, so a layout never renders `<Outlet />` itself.

## API

```tsx
// routes/_layout.tsx
import { type LayoutProps, ProgressBar } from "@fast/core";

export default function RootLayout({ children }: LayoutProps) {
  return (
    <>
      <Nav />
      <ProgressBar />
      <main>{children}</main>
    </>
  );
}
```

| Export                       | Purpose                                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `children`                   | The layout's prop holding the matched child route: the next layout down, or the page                                       |
| `LayoutProps`                | The type of a layout's props, `{ children: Node }`. A page gets `PageProps` instead and never receives `children`          |
| `<Outlet />`                 | Internal. The router's child slot, which Fast passes to each layout as `children`. Do not render it inside a `_layout.tsx` |
| `<ProgressBar />`            | A navigation progress indicator driven by `url.pending`                                                                    |
| `_renderOutletSSR`           | Internal. The server-side counterpart, called by the render pipeline                                                       |
| `export const titleTemplate` | Wraps the title of every page beneath the layout: `"%s                                                                     | Admin"`. Exactly one `%s` |
| `export const title`         | The title of pages beneath the layout that export none, wrapped by its own template                                        |

Layouts nest by directory. `routes/_layout.tsx` wraps everything; `routes/admin/_layout.tsx` wraps `/admin/*` inside the root layout. A page under `routes/a/b/` renders inside every `_layout.tsx` from `routes/` down to `routes/a/b/`, outermost first, skipping directories that have none. This holds in `fast dev`, `fast start` and the static pre-render, for SSR, static, ISR and PPR pages alike. The page's directory decides, not its URL: a file with `export const path` keeps the layouts of the folder it sits in.

On a client navigation, the layouts the old and new page share keep their DOM and state. Only the layouts below the first one that differs are rendered again, so going from `/admin/users` to `/admin/settings` keeps the admin sidebar mounted, and leaving `/admin` removes it. A nav partial (`navigation = "server"`) holds the page alone; the layouts around it stay on the client.

A `_layout.tsx` must have a default export. One without stops `fast dev` and `fast build`, naming the file, and so does a `titleTemplate` literal without exactly one `%s`. Nested templates chain inner to outer: `/admin/users` under `"%s | Admin"` inside `"%s | Riffline"` is titled `Users | Admin | Riffline`. See [page titles](/docs/routing/export-based-routing#page-titles).

## Why

A layout is state that must survive navigation. A nav bar with an open menu, a sidebar scrolled halfway, a theme toggle: all of it should still be there after the user clicks a link, and none of it should re-mount. Because Fast components run once, a layout that is not re-mounted is genuinely not re-run, so the open menu simply stays open with no state lifting.

The ordering detail that matters: layouts render last in the SSR pass, after their children. That is efficient, and it is also why the layout is the component that breaks when hydration ids drift. Every id allocated by every child comes before the layout's, so any divergence between the server tree and the client tree lands on the layout's handlers. If a theme toggle in your layout stops working, the cause is almost never the layout. It is a child that rendered differently on the client, and the usual culprit is a [`query()` without a `key`](/docs/reactivity/query).

## How to use

```tsx
// routes/_layout.tsx
import { type LayoutProps, ProgressBar, state } from "@fast/core";

export default function RootLayout({ children }: LayoutProps) {
  const theme = state<"light" | "dark">("light");
  return (
    <div data-theme={theme.value}>
      <header>
        <a href="/">Riffline</a>
        <button onClick={() => (theme.value = theme.value === "light" ? "dark" : "light")}>
          Theme
        </button>
      </header>
      <ProgressBar />
      <main>{children}</main>
    </div>
  );
}
```

```tsx
// routes/admin/_layout.tsx  — nested inside the root layout
import type { LayoutProps } from "@fast/core";

export default function AdminLayout({ children }: LayoutProps) {
  return (
    <div className="admin">
      <AdminSidebar />
      {children}
    </div>
  );
}
```

A layout that fetches must key its query, like any other SSR query:

```tsx
const me = query(() => fetch("/api/me").then((r) => r.json()), { key: "layout-me" });
```

## Compared with

|                             | Fast                                | Next.js                   | Astro                                                      | TanStack Start               |
| --------------------------- | ----------------------------------- | ------------------------- | ---------------------------------------------------------- | ---------------------------- |
| File                        | `_layout.tsx`                       | `layout.tsx`              | A component you import, or `<slot />` in a layout `.astro` | `route.tsx` with an `Outlet` |
| Child slot                  | `{children}` prop                   | `{children}` prop         | `<slot />`                                                 | `<Outlet />`                 |
| Preserved across navigation | Yes                                 | Yes                       | No, full page loads by default                             | Yes                          |
| Nesting                     | By directory                        | By directory              | By import                                                  | By route tree                |
| Loading state               | `<ProgressBar />` off `url.pending` | `loading.tsx` per segment | View Transitions                                           | `pendingComponent` per route |

Fast and Next both pass children as a prop rather than using a slot component, which is more explicit and lets a layout position children anywhere without an import.

Astro is the outlier: its default is a full page navigation, so a layout is re-rendered on every route change and cannot hold client state across one. View Transitions and its persistent-island directives narrow this, but preserved layout state is not the default the way it is in the other three.

Next's `loading.tsx` is more granular than `<ProgressBar />`: it gives each route segment its own suspense fallback, streamed. Fast has one global progress indicator driven by `url.pending`, which is simpler and less capable.

## Examples

A layout with a sidebar whose scroll position survives navigation, needing no code to do so:

```tsx
export default function DocsLayout({ children }: LayoutProps) {
  return (
    <div className="docs">
      <nav className="docs-sidebar">
        <TableOfContents />
      </nav>
      <article>{children}</article>
    </div>
  );
}
```

Conditional chrome, without re-mounting on every route change:

```tsx
export default function RootLayout({ children }: LayoutProps) {
  return (
    <>
      <Show when={compute(() => url.pathname !== "/login")}>
        <Nav />
      </Show>
      {children}
    </>
  );
}
```

Reacting to the current route inside a layout:

```tsx
<a href="/explore" className={compute(() => (url.pathname === "/explore" ? "active" : ""))}>
  Explore
</a>
```
