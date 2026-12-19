---
title: "Rendering modes and hydration"
---

# Rendering modes and hydration

How a page becomes HTML on the server, and how the browser takes it over without rebuilding it. Whether that HTML is rendered per request or once at build is the page's render mode: a page that declares none is static when it needs nothing from the request and SSR otherwise (see [static by default](/docs/rendering/static-by-default)), and [ISR, PPR and static](/docs/rendering/isr-ppr-static) covers the modes a page can declare. Hydration works the same in every mode.

## API

```ts
// Client
import { bootstrap, hydrate, hydrateApp, initRouter, mountApp } from "@fast/core/client";
// Server
import { registerSSRRoute, renderToString, server, ssrFetch } from "@fast/core/server";

function bootstrap(Page, container?): "hydrate" | "mount";
```

`bootstrap` is the normal client entry. It calls `initRouter()`, then hydrates if the server embedded state (`#fast-state` is present in the document) and client-mounts otherwise. The return value says which path it took, which is useful in tests.

| Export                       | Use                                                             |
| ---------------------------- | --------------------------------------------------------------- |
| `renderToString(component)`  | Render to an HTML string on the server                          |
| `registerSSRRoute`           | Register a route with the SSR pipeline                          |
| `ssrFetch`                   | Fetch during a server render, so the request is made in-process |
| `hydrateApp(Outlet)`         | Attach handlers and reactivity to server-rendered HTML          |
| `mountApp(Page, container?)` | Build the DOM from scratch, no SSR                              |
| `bootstrap(Page)`            | Pick between the two automatically                              |

Three artefacts the server emits that the client reads:

| Marker                     | Meaning                                      |
| -------------------------- | -------------------------------------------- |
| `data-fast-ev="N"`         | This element has handler number N            |
| `<!--fast:cN-->`           | A reactive text node boundary                |
| `<!--show:cfN-->`          | A control-flow branch boundary               |
| `<script id="fast-state">` | Serialised query results, keyed by `q:<key>` |

## Why

Hydration in Fast is not "render again and diff". Components run once, and on the client that single run is spent attaching rather than building: the DOM already exists, so hydration walks it, matches `data-fast-ev` ids to the handler map, and binds reactive text nodes to the comment markers the server left behind.

That is fast, and it is strict. Because ids are allocated in render order, the client's traversal must visit the same nodes in the same order as the server's render. Anything that makes the client tree differ shifts every subsequent id.

This is the sharpest operational edge in the framework, and it is worth understanding rather than memorising:

- A `query()` without a `key` starts at `null` on the client, so the client renders a loading branch where the server rendered data. Different node counts, shifted ids, broken handlers, and the breakage appears in whatever renders last, which is the layout.
- A component whose output depends on `typeof window`, `Date.now()`, or `Math.random()` produces the same class of drift.
- A value the server and the browser compute differently. Server `state()` and `store()` are constants, so both start from the same values, but a render-time browser write (a page setting a store its layout reads) or anything from the list above still differs: a reactive text binding shows the server's value, then the browser's once hydrated (a visible flicker), and a `<Show>`, `<Switch>` or `{cond && ...}` whose branch differs is replaced with the browser's branch right after hydration, with a dev warning naming both values. The server records each branch and the id counters after it in the region's closing comment, so the ids after a replaced branch stay aligned. See [server and shared state](/docs/reactivity/server-and-shared-state).
- A `<For>` whose client list differs from the server's would do the same thing, which is why the server writes a boundary comment before each row carrying the id counters and the row's `key`. Hydration skips a server row the client has no item for without shifting later ids, and rebuilds a row whose key does not match the client's item.

The framework's answer to the first two is the same: make the client's first render identical to the server's, then let reactivity take over. `query({ key })` transfers the data so the first render matches. `bootstrap` reads `#fast-state` synchronously at construction, not a tick later, because a tick later is already after the hydrating render.

## How to use

```ts
import { Outlet } from "@fast/core";
// entry.client.ts
import { bootstrap } from "@fast/core/client";

bootstrap(Outlet);
```

Then the rules:

1. Give every query that runs during SSR a stable `key`, unique across the document.
2. Do not branch on `typeof window` inside a component's render path. Branch inside an `onMount` handler, which runs after hydration.
3. Do not use `Date.now()` or `Math.random()` in render output. Pass them in as props resolved on the server.

When hydration does break, the symptom will usually be "the layout's buttons do nothing". Do not start in the layout. Look for a child that rendered differently, and the fastest way to find it is to compare the server HTML's marker count to the client's.

## Compared with

|                    | Fast                          | Next.js                                 | Astro                                 | TanStack Start                   |
| ------------------ | ----------------------------- | --------------------------------------- | ------------------------------------- | -------------------------------- |
| Hydration unit     | The whole page                | The whole page, minus Server Components | Per island                            | The whole page                   |
| What ships         | All component code            | Client Component code only              | Island code only                      | All component code               |
| Mechanism          | Walk the DOM, bind by id      | React reconciles against existing DOM   | Each island mounts independently      | React reconciles                 |
| Mismatch behaviour | Handlers bind wrong, silent   | Warning, then client render wins        | Not possible, islands are independent | Warning, then client render wins |
| Data handoff       | `#fast-state`, keyed by query | RSC payload                             | Props serialised per island           | Dehydrated loader cache          |

The mismatch row is the honest weakness. React logs a hydration mismatch warning and then repairs itself by re-rendering on the client, so a mismatch is a performance problem and a console warning. Fast's binding is positional, so a mismatch is a correctness problem and it is silent. That is the cost of not having a virtual DOM to fall back on, and it is why `key` on `query()` is not optional advice.

Astro's islands architecture avoids the problem structurally. Each island hydrates independently with its own serialised props, so there is no global id ordering to get wrong, and a broken island cannot break another one. The trade is that islands cannot share reactive state directly.

Next's RSC model ships less code than any of the others, because Server Components never reach the client at all. Fast ships every component's code, and its answer to bundle size is `<Lazy>` and route-level splitting rather than a server/client component split.

## Examples

The standard client entry:

```ts
import { hydratePortals, Outlet } from "@fast/core";
import { bootstrap } from "@fast/core/client";

bootstrap(Outlet);
hydratePortals();
```

A component written so that it hydrates cleanly:

```tsx
export default function Clock() {
  const now = state<string | null>(null); // null on both server and client
  return (
    <time
      onMount={() => {
        now.value = new Date().toISOString();
      }}
    >
      {compute(() => now.value ?? "")} {/* server and client agree: empty */}
    </time>
  );
}
```

The same component written so that it breaks:

```tsx
// Server renders a timestamp, client renders a different one.
// Same node count here, so this one is benign, but the pattern is the hazard.
<time>{new Date().toISOString()}</time>
```

Checking marker counts when something is wrong:

```bash
curl -s localhost:3000/ | grep -o 'data-fast-ev' | wc -l
```

Compare that against what the client expects. A large discrepancy points at the divergent component rather than at the layout showing the symptom.
