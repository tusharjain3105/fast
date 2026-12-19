---
title: "Lazy, Portal and Dynamic"
---

# Lazy, Portal and Dynamic

Three components for deferring work, escaping the DOM tree, and marking a hole in a static shell.

## API

```tsx
// Code splitting
function lazy<T>(loader: () => Promise<{ default: FastComponent<T> }>): LazyDescriptor<T>;

interface LazyProps {
  component: LazyDescriptor;
  fallback?: Node;
  [key: string]: unknown; // everything else is forwarded to the loaded component
}

// Rendering outside the parent
interface PortalProps {
  to?: string;
  children?: Node | Node[];
}
interface PortalTargetProps {
  name: string;
}
function hydratePortals(): void;

// A hole in a partially prerendered shell
interface DynamicProps {
  children?: Node;
  fallback?: Node;
}
```

Import from `@fast/core`. `Lazy` and `lazy` are also on `@fast/core/client`.

| Export                                  | Purpose                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `lazy(loader)`                          | Wraps a dynamic import into a descriptor. Deliberately thin: no caching, so each `<Lazy>` instance is independent. |
| `<Lazy component={d} fallback={...} />` | Mounts the descriptor's component when it resolves. Client-only: during SSR it renders the fallback.               |
| `<Portal to="name">`                    | Renders children into a named target, defaulting to `document.body`                                                |
| `<PortalTarget name="x" />`             | Declares where a named portal lands                                                                                |
| `hydratePortals()`                      | Moves server-rendered portal content to its target after hydration                                                 |
| `<Dynamic fallback={...}>`              | Marks a region as dynamic inside a PPR shell. See [PPR](/docs/rendering/isr-ppr-static).                           |

## Why

**`Lazy`** exists because a route should not pay for a modal it may never open. The split point is the dynamic import, and `lazy()` is only a branded wrapper around it so `<Lazy>` can tell a descriptor from a plain component function. It caches nothing on purpose: caching the resolved module inside the descriptor would make two `<Lazy>` instances share state, and the module system already caches the import.

During SSR `<Lazy>` renders the fallback rather than the component. Server rendering a component and then loading it again on the client would mean shipping the chunk anyway, which defeats the split.

**`Portal`** solves the problem every modal and tooltip has: the element belongs to a component logically but must escape its parent's `overflow`, `z-index` and `transform` to be positioned correctly. Portal keeps the ownership in the component tree and moves the node in the DOM tree.

Server rendering a portal is the interesting part. The server has no live DOM to move nodes into, so it renders the content inline with a `data-portal` marker and `display: none`, and `hydratePortals()` relocates it on the client. That means the content is in the HTML for crawlers and for a no-JavaScript reader, at the cost of one relocation on hydration.

**`Dynamic`** is not a general-purpose component. It marks a region that must be excluded from a prerendered static shell, so the shell can be cached and the hole filled per request.

## How to use

```tsx
const Editor = lazy(() => import("./Editor"));

<Show when={editing}>
  <Lazy component={Editor} fallback={<p>Loading the editor…</p>} draft={draft} />
</Show>;
```

Extra props (`draft` here) are forwarded to the loaded component. Put the `<Lazy>` behind a `Show` so the import only fires when the branch mounts.

```tsx
// somewhere near the end of the layout
<PortalTarget name="modals" />

// anywhere in the tree
<Portal to="modals">
  <Dialog onClose={...} />
</Portal>
```

Call `hydratePortals()` once during client bootstrap if any portal is server-rendered. Omitting it leaves the content hidden inline, which is a silent visual bug rather than an error.

## Compared with

|                        | Fast                             | Next.js (React)                                | Astro                                              | TanStack Start                               |
| ---------------------- | -------------------------------- | ---------------------------------------------- | -------------------------------------------------- | -------------------------------------------- |
| Code splitting         | `lazy()` + `<Lazy>`              | `next/dynamic`, or `React.lazy` + `<Suspense>` | Islands are split by default                       | `React.lazy`, route-level splitting built in |
| Split granularity      | Per `<Lazy>`                     | Per import                                     | Per island                                         | Per route, plus manual                       |
| SSR of the lazy part   | Fallback only                    | `ssr: true` renders it on the server           | Island renders server-side, hydrates per directive | Configurable                                 |
| Portal                 | `<Portal to>` + `<PortalTarget>` | `createPortal(node, domNode)`                  | Island framework's own                             | React's own                                  |
| Server-rendered portal | Yes, inline then relocated       | No, client only                                |                                                    | No                                           |

Next's `next/dynamic` with `ssr: true` is more capable than `<Lazy>`: it can server-render the component and still split the client chunk, because RSC lets the server send rendered output without sending code. Fast's `<Lazy>` cannot do that, so anything above the fold should be a normal import and `<Lazy>` should be reserved for things behind an interaction.

React's `createPortal` takes a DOM node directly, which is more flexible than a named target but requires the node to exist when you call it, and has no server-rendering story at all. The named-target indirection is what lets Fast render portals during SSR.

Astro's islands are the same idea as `<Lazy>` pushed to be the default: nothing is hydrated unless a `client:*` directive says so, and `client:visible` in particular does what a `<Lazy>` behind an intersection observer would do, with no code.

## Examples

A modal that costs nothing until opened:

```tsx
const SettingsDialog = lazy(() => import("./SettingsDialog"));

function Header() {
  const open = state(false);
  return (
    <>
      <button onClick={() => (open.value = true)}>Settings</button>
      <Show when={open}>
        <Portal to="modals">
          <Lazy
            component={SettingsDialog}
            fallback={<div className="dialog-skeleton" />}
            onClose={() => (open.value = false)}
          />
        </Portal>
      </Show>
    </>
  );
}
```

A toast stack, where any component can push into one place:

```tsx
// _layout.tsx
<PortalTarget name="toasts" />

// anywhere
<Portal to="toasts"><Toast message={msg} /></Portal>
```

Bootstrap with portal hydration:

```ts
// entry.client.ts
import { bootstrap, hydratePortals } from "@fast/core/client";
bootstrap(App);
hydratePortals();
```
