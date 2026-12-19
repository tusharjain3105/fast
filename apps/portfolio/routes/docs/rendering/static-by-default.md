---
title: "Static by default"
---

# Static by default

A page that declares no render mode is resolved automatically: static when it provably needs nothing from the request, SSR otherwise. Nothing to write.

## API

There is no export to add. A page with no `export const renderMode` is resolved by `fast build` and `fast dev`:

```tsx
// routes/about.tsx: pre-rendered by fast build, served as a file by fast start
export default function About(): Node {
  return <h1>About us</h1>;
}
```

What changes the result:

```ts
// routes/<page>.tsx
export const renderMode: "ssr" | "static" | "isr" | "ppr"; // declared: always wins, never resolved
export function params(): Array<Record<string, string>>; // a page with [params]: the paths to resolve

// routes/**/_middleware.ts
export const pure = true; // this middleware reads nothing per request, so pages under it may be static

// fast.config.ts
export default { render: { default: "auto" } }; // "auto" (default) or "ssr", the off switch
```

A page is **static** when all of these hold, and **SSR** otherwise:

| Rule                           | SSR when                                                                                                                                                                                                                                                                                                          | Reason shown                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| No guard                       | The page or a layout exports `guard`                                                                                                                                                                                                                                                                              | `has a guard`                                                                |
| Params are listed              | The route has `[params]` and no `params()` export                                                                                                                                                                                                                                                                 | `has params`                                                                 |
| No data loads in the source    | The page, its layouts, the middleware above it, or any app module they import (followed through tsconfig paths and aliases, at any depth) has a `loader` export, calls `query()`, `rpc()`, `fetch`, `Fast.server` or a `createDb` read, or imports a `.server` module, anywhere the server can run it (see below) | `loads data: loader`, `loads data: query()`, ...                             |
| No I/O client imported         | Any of those modules imports `bun:sqlite`, `Bun.sql`, `Bun.redis`, `pg`, `postgres`, `mysql2`, `ioredis`, `redis`, `mongodb`, `@prisma/client`, `drizzle-orm`, `kysely`, `axios`, `undici`, `node:http`, `node:https`, `node:net`, `@fast/cache`, `@fast/session` or `@fast/auth`                                 | `loads data: import "pg"`, ...                                               |
| Middleware is pure             | A `_middleware.ts` above the page is anything but `cors()`, `compose()` of pure middleware, or a module with `export const pure = true`                                                                                                                                                                           | `middleware runs per request`                                                |
| A tracked render reads nothing | Importing those modules, or rendering the layouts and the page once, reads a header, a cookie, the session, the user, any `Fast.server` field, the query string, `request.url`, `url.href`, a route param, or a `preference()`                                                                                    | `reads cookie "session"`, `reads url.query`, `reads preference "theme"`, ... |
| The render finishes            | The render throws or takes over 10 seconds                                                                                                                                                                                                                                                                        | `render failed: ...`, `render timed out`                                     |

The source check skips a load the server never runs: one in a comment, one inside `onMount` or another event handler (`onClick`, `on:click`) on an HTML element, and one inside a local function that only those handlers call. A layout that fetches the signed-in user in `onMount` keeps its pages static. A handler passed as an `on*` prop to a component still counts, because the component could call it while it renders, and so does an exported function, a function the render calls, and a load in a file that does not parse.

Each reason carries the `file:line` of the read or load when Fast knows it. `url.pathname` is not a read: it is the same for every visitor of the path. Other packages (a date library, a markdown parser) do not block static on their own; only what they do during the tracked render counts.

A page with `params()` is resolved once per listed path, so one path can be static while another is SSR. Each path is served in its own mode, and the route table gets a row per path when they differ.

`fast build` prints the route table, and writes it to `.fast/dist/render-modes.json`, which `fast start`, Studio and the MCP `list_routes` tool read:

```text
  Route            Mode     Why
  /                static   auto
  /about           static   auto
  /admin           ssr      auto: middleware runs per request (routes/admin/_middleware.ts:9)
  /posts/[slug]    ssr      auto: has params, loader (routes/posts/[slug].tsx:4)
  /todos           ssr      auto: loads data: .server import (routes/todos/index.tsx:3)
  /pricing         isr      declared
```

`fast dev` shows the same result for the page you are on:

| Where                                                    | Shows                                                                                          |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `X-Fast-Render-Mode` response header (with Studio on)    | The mode the page was served in: `static` or `ssr` for an undeclared page                      |
| `X-Fast-Render-Mode-Source` response header (dev only)   | `declared`, `auto`, or `resolving` while the first resolution runs                             |
| The mini studio pill and its Speed tab                   | `static (auto)` or `ssr (auto)`, with the reason and `file:line`                               |
| Studio's Speed report and routes list, MCP `list_routes` | The same, per page (`renderModeSource`, `renderModeLabel`, `renderModeReason`, `renderModeAt`) |

## Why

Most pages in most apps are the same for every visitor: an about page, a pricing page, a layout with a nav menu built from a config file. Rendering them per request is wasted work, and asking the developer to remember `renderMode = "static"` on each one means most never get it. So the default is the other way round: a page is static unless something in it needs the request.

The rule is "never wrong beats sometimes useful". A static page is rendered once and served to everyone, so one visitor's cookie or session in it would be served to the next visitor. Auto therefore makes a page static only when two independent checks agree: the source check finds no data load the server can run anywhere the page can reach, and a tracked render records no request read. Either alone has gaps. The source check cannot see a read behind a variable; the tracked render cannot see a load the render did not happen to run.

Pages that load data stay SSR, even when the data rarely changes. Freezing a database read at build time would serve stale data with nothing to tell you so. A page whose data can be cached says so with `renderMode = "isr"`.

Middleware is never run to resolve a mode, because running it means its side effects (a log line, a database write, a redirect) and possibly a hang, at build time. So any middleware makes the pages under it SSR, unless Fast knows it is pure (`cors()`, `compose()` of pure ones) or you say so with `export const pure = true`.

Auto chooses only between static and SSR. ISR and PPR trade freshness for speed, and that trade is yours to make.

## How to use

Write pages as usual. Run `fast build` and read the route table: every SSR row says why. To make a page static, remove what the reason names (move a per-visitor part into the browser, or a cookie read into a client-side `query()` of an API route), or declare a mode.

Declare a mode when auto's choice is not the one you want:

```tsx
// routes/now.tsx: a per-request value, so never frozen
export const renderMode = "ssr";

export default function Now(): Node {
  return <p>Rendered at {new Date().toISOString()}</p>;
}
```

A declared `renderMode` always wins and is never resolved. An explicit `"static"` on a page that reads the request keeps the [BYPASS rule](/docs/rendering/isr-ppr-static): that request is rendered like SSR and not cached, and `fast dev` warns.

Turn auto off for the whole app, so every undeclared page renders per request as before:

```ts
// fast.config.ts
export default { render: { default: "ssr" } };
```

Under `"ssr"` nothing is resolved, the route table shows `render.default "ssr"` for each undeclared page, and Studio's Speed report goes back to suggesting `renderMode = "static"` where it is safe, with an Apply button.

Mark your own middleware pure when it reads nothing per request:

```ts
// routes/docs/_middleware.ts
import type { Middleware } from "@fast/core/server";

export const pure = true;

const middleware: Middleware = async (_ctx, next) => {
  const response = await next();
  response.headers.set("X-Frame-Options", "DENY");
  return response;
};

export default middleware;
```

`pure` is a promise Fast does not check. A middleware marked pure that reads a cookie or redirects some visitors lets a page under it be pre-rendered and served to everyone.

The caveats:

- **Frozen values.** `Date.now()`, `new Date()` with no arguments, `Math.random()` and `crypto.randomUUID()` called from app code during a static render keep the page static, and the value is frozen at build time. `fast build` and `fast dev` warn once per page with each call's `file:line`: `/footer-demo is static: Date.now() (routes/footer-demo.tsx:3) frozen at build. Declare renderMode = "ssr" for a per-request value.` A footer year is fine frozen; a "rendered at" timestamp is not. Files read at build (`readFileSync`, `Bun.file`) are frozen the same way, without a warning.
- **Import-time reads.** Modules are imported inside the tracked scope, so a request read or `fetch` at a module's top level is recorded. A dynamic `import(variable)` is invisible to the source check, and a load inside such a module is caught only if the tracked render runs the import.
- **Each `params()` path stands alone.** A page with `[slug]` and no `params()` is SSR: one render could not stand for every slug. With `params()`, each listed path is pre-rendered; a path that is not listed is rendered per request.
- **Dev blind spot.** `fast dev` resolves every undeclared page at startup, in a separate process, and re-resolves a page when it, a layout, a middleware above it or an app module it imports changes (a `_layout` or `_middleware` file, `env.ts` or `.env` change re-resolves every page). While a page resolves, or right after an edit, it is served SSR. Edits inside `node_modules` or to files outside the project root are not watched: a page that was static keeps that result until you restart `fast dev`. `fast build` always resolves fresh.
- **Build time.** Resolution adds one tracked render per undeclared page, and that render is the page's pre-render, so a static page is not rendered twice. A page that stops at the source check costs a few tens of milliseconds.

## Compared with

|                   | Fast                                                           | Next.js                                                                                               | Astro                                                  | TanStack Start                    |
| ----------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------- |
| Default           | Static when provably safe, SSR otherwise                       | Static unless the page uses a dynamic API (`cookies()`, `headers()`, `searchParams`) or uncached data | Static (`output: "static"`), unless `output: "server"` | SSR, prerender is opt-in          |
| What decides      | A source check plus one tracked render, both must agree        | What the render calls, at build                                                                       | The config and `export const prerender`                | Prerender config                  |
| Data loads        | Keep the page SSR                                              | Run at build, and the page stays static with that data unless it opts out                             | Run at build on static pages                           | Run at build on prerendered pages |
| Seeing the result | Route table at build, headers and Studio in dev                | Route table at build (`○` static, `ƒ` dynamic)                                                        | Build output                                           | Build output                      |
| Off switch        | `render: { default: "ssr" }`, or `renderMode = "ssr"` per page | `export const dynamic = "force-dynamic"`                                                              | `output: "server"`, or `prerender = false`             | It is off by default              |

Next's App Router is the closest: it also renders a page at build and makes it dynamic when the render touches a dynamic API. The difference is data. Next prerenders a page whose `fetch` or database read touches no dynamic API, so the page is static with the data it saw at build until it is revalidated. Fast keeps any page that loads data SSR, because it cannot prove the data fresh; ISR is the explicit way to cache it.

Astro's static default is a project setting: every page is pre-rendered unless the project or the page opts out, and a pre-rendered page has no request to read. Fast decides per page, from what the page does, and never pre-renders a page that reads the request.

## Examples

A layout with a nav menu from a config file, and a page with no data: both static.

```tsx
// routes/_layout.tsx
import type { LayoutProps } from "@fast/core";

import { links } from "../lib/nav";

export default function Layout({ children }: LayoutProps): Node {
  return (
    <>
      <nav>
        {links.map((link) => (
          <a href={link.href}>{link.label}</a>
        ))}
      </nav>
      {children}
    </>
  );
}
```

A page that reads a cookie: SSR, with the reason.

```tsx
// routes/dashboard.tsx
import { Fast } from "@fast/core/server";

export default function Dashboard(): Node {
  const user = Fast.server.cookies.get("user");
  return <h1>Hello, {user}</h1>;
}
```

```text
  /dashboard   ssr   auto: loads data: Fast.server (routes/dashboard.tsx:4)
```

A page with params, static for each listed path:

```tsx
// routes/docs/[slug].tsx
export function params(): Array<{ slug: string }> {
  return [{ slug: "install" }, { slug: "routing" }];
}

export default function Doc({ slug }: { slug: string }): Node {
  return <DocBody slug={slug} />;
}
```

Checking a page's mode from curl, in `fast dev`:

```bash
curl -sI localhost:3000/about | grep -i x-fast-render-mode
# x-fast-render-mode: static
# x-fast-render-mode-source: auto
```
