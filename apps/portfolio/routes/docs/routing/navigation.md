---
title: "Navigation, guards and prefetching"
---

# Navigation, guards and prefetching

The url store, client-side navigation, route guards, and chunk prefetching.

## API

```ts
import { matchPath, navigate, redirect, url } from "@fast/core";
import { initRouter, navFetch } from "@fast/core/client";

interface UrlStore {
  href: string; // writable
  readonly pending: boolean; // true during a navigation
  readonly from: string | null;
  readonly to: string | null;
  readonly pathname: string;
  readonly hash: string;
  readonly query: Record<string, string>;
  readonly params: RouteParams; // same values as the page's params prop
}

function navigate(targetHref: string): void; // no-op on the server
type RouteParams = Record<string, string | string[]>; // a catch-all is string[]
function matchPath(pattern: string, pathname: string): RouteParams | null;
```

Guards:

```ts
type GuardFn<P> = (ctx: GuardContext<P>) => Promise<undefined | RedirectResult>;

interface GuardContext<P> {
  pathname: string;
  query: Record<string, string>;
  params: P;
  request?: Request;
  session?: unknown;
}

function redirect(url: string): RedirectResult;
```

A guard returning `undefined` allows the navigation. Returning `redirect("/login")` aborts it and navigates elsewhere.

Active links:

```tsx
<a href="/explore">Explore</a>                         // aria-current="page" while on /explore
<a href="/explore" activeClass="underline">Explore</a> // also adds "underline" while there
```

| Prop or key                              | Type                       | Default | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------- | -------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| automatic `aria-current`                 |                            | on      | A same-origin `<a href>` whose path is the current page gets `aria-current="page"`: on the server for hrefs starting with `/`, and in the browser for every same-origin href, relative ones included, after hydration and every navigation. Query and hash are ignored, `/x/` and `/x` match each other, and a hash-only href (`#top`) is never marked. A `target="_blank"` link to the current page is marked too. Removed when it stops matching |
| `aria-current` on the link               | `boolean` or an ARIA token |         | Yours always wins, `aria-current={false}` included: Fast leaves the attribute alone. One exception: a server-rendered `aria-current="page"` reads the same as Fast's own, so after hydration Fast moves it on navigation                                                                                                                                                                                                                           |
| `activeClass`                            | `MaybeReactive<string>`    | none    | Joined to the link's class list while it matches, removed when it does not. Other classes, reactive ones included, are untouched                                                                                                                                                                                                                                                                                                                   |
| `routes.ariaCurrent` in `fast.config.ts` | `boolean`                  | `true`  | `false` turns automatic marking off everywhere                                                                                                                                                                                                                                                                                                                                                                                                     |

Links stay plain static markup: the server marks the finished page once, and the browser keeps
one `url.pathname` subscription that updates every link in a single pass, so 100 links cost what
one does. `activeClass` is the exception: such a link renders through the runtime and carries a
hydration marker, so the browser knows which class is its own.

`data-*` attributes are always yours: Fast reads none of them. `data-active={true}` renders
`data-active="true"`, a number renders as its text, and `null` or `undefined` leaves the attribute
out, on the server, while hydrating and on the client.

Prefetching:

```tsx
<a href="/articles/hello" prefetch>
  Hello
</a> // fetches the route's code on hover or focus
```

```ts
import { registerChunkUrl, triggerPrefetch } from "@fast/core";
```

The browser loads a route's page and layout modules when it is first visited: a full load imports the page's own route and its layouts, and a client navigation imports the next route before rendering it, keeping the current page on screen meanwhile. `<a prefetch>` fetches that route's modules ahead of the click with `<link rel="modulepreload">`, which downloads and parses them without running them, so a module-level `query()` in the route still waits for the visit. A route whose modules fail to load (a deploy replaced its chunk) is loaded in full instead. `fast build` writes each route as its own chunk, and a built page preloads its route's and layouts' chunks alongside the client entry. Every client file's name carries a hash of its content, so `fast start` serves it to be cached forever, and a redeploy changes the name of each file that changed; a file without a hash is revalidated on every use.

Navigation partials:

```ts
await navFetch("/explore"); // fetches /__fast/nav/explore, returns { html, head, state }
```

## Why

`url` is a store rather than a hook because it needs to be readable from anywhere: a module, a guard, a component that is not a route. Every field is reactive, so `url.pathname` in a `compute()` gives you an active-link class with no router context and no subscription to manage.

`pending`, `from` and `to` exist so a navigation is observable while it is happening. That is what `<ProgressBar />` reads, and it is what lets a layout dim the outgoing page rather than freezing.

`initRouter()` intercepts same-origin anchor clicks and turns them into `navigate()` calls, and it is careful about what it does not intercept: modified clicks (meta, ctrl, shift, alt), non-left buttons, `target` other than `_self`, `download` links, and anything whose URL fails to parse. An unparseable href defers to the browser rather than guessing, because being wrong about same-origin is worse than not intercepting.

Guards run before a navigation commits, which is the only place a redirect is free. Redirecting after the page has rendered means the user sees the protected page for a frame.

`navFetch` is the other half of export-based routing. A client-side navigation fetches the page's path under `/__fast/nav` (`/explore` becomes `/__fast/nav/explore`), the server treats it as a `nav` request for `/explore` rather than `html` or `api`, and returns a JSON partial with the HTML, the head, and the hydration state, so the client swaps content without a document parse. A loader fetch does the same under `/__fast/data`.

Those are their own URLs, rather than headers on the page URL, so the page URL has one answer. A pre-rendered page can then be a static file that no request header changes, which `fast start` serves straight from Bun's router, and a shared cache can never hand the JSON to a document request even if it ignores `Vary`. A query marker (`/explore?_fast=nav`) would not work: Bun's router and most static hosts match on the path alone. Middleware, loaders and handlers still see the page's own URL. A navigation only reads, so the server answers `405` to any method but `GET` and `HEAD` on these URLs, and a cross-origin href is fetched as it is, never rewritten onto this origin. The `X-Fast-Nav` and `X-Fast-Loader` headers this replaced still work on the dynamic path for one release, but not on a page `fast start` serves natively.

## How to use

```tsx
import { url, navigate } from "@fast/core";

<a href="/explore">Explore</a>              // intercepted by initRouter, no reload
<button onClick={() => navigate("/riff/7")}>Open</button>

<span>{compute(() => url.query.tab ?? "all")}</span>
```

Style the current page's link with the attribute Fast already sets, or name a class:

```tsx
// Tailwind: aria-current is set on the server, so the first paint is already right
<a href="/explore" class="text-sm aria-[current=page]:font-bold">Explore</a>

// The data-state pattern works on links too: data-active is a plain attribute
<a href="/explore" class="text-sm data-[active=true]:underline" data-active={url.pathname === "/explore"}>
  Explore
</a>

<a href="/explore" class="text-sm" activeClass="underline">Explore</a>
```

Before PRD-133, `data-active="cls"` on a link applied `cls` while it matched. It is a plain attribute
now; write `activeClass="cls"`. `fast dev` prints one hint when it sees a `data-active` that is not
`"true"` or `"false"`.

Writing `url.href` navigates too, which is occasionally handier than calling `navigate`.

To link to another page of the app by a typed value rather than a string, use [`routes`](/docs/routing/linking-with-routes): `<a href={routes.about}>` and `navigate(routes.blogs.slug({ slug }))`.

To change only the query string (a search box, a page number, a filter), use [`searchParam()`](/docs/routing/search-params) rather than `navigate()`: it writes the URL without a navigation or a loader call, types the value, and debounces typing.

Guards, typically in the route config:

```ts
const requireAdmin: GuardFn = async (ctx) => {
  const user = await currentUser(ctx.request!);
  if (user === null) return redirect(`/login?next=${encodeURIComponent(ctx.pathname)}`);
  if (user.role !== "admin") return redirect("/");
  return undefined;
};
```

Guards are not a substitute for server-side checks. A guard runs in the client for a client navigation, so it improves the experience and protects nothing. Guards are deprecated in favour of a [`_middleware.ts`](/docs/server/context-and-api-routes), which runs on the server for pages, route handlers and `rpc()` calls. A client navigation to a path a middleware covers always reaches the server, and a middleware redirect becomes a real navigation.

## Compared with

|                         | Fast                              | Next.js                                             | Astro                                  | TanStack Start                              |
| ----------------------- | --------------------------------- | --------------------------------------------------- | -------------------------------------- | ------------------------------------------- |
| Current route           | `url` store, readable anywhere    | `usePathname`, `useSearchParams`, `useParams` hooks | `Astro.url` on the server only         | `useRouterState`, typed                     |
| Programmatic navigation | `navigate(href)`                  | `router.push(href)` from `useRouter`                | `window.location`, or View Transitions | `navigate({ to })`, typed                   |
| Link                    | Plain `<a>`, intercepted          | `<Link>` component                                  | Plain `<a>`, full reload by default    | `<Link>` component, typed                   |
| Guards                  | `GuardFn` returning `redirect()`  | `middleware.ts` at the edge, plus per-page checks   | Middleware                             | `beforeLoad` per route                      |
| Typed routes            | No                                | No (typed routes are experimental)                  | No                                     | Yes, `to` is checked against the route tree |
| Prefetch                | `triggerPrefetch`, chunk registry | Automatic on `<Link>` in viewport                   | `<ClientRouter>` prefetch              | On hover or intent, configurable            |

The plain-`<a>` choice is worth defending. A `<Link>` component gives the framework a hook for prefetching and lets it type-check the destination, which is exactly what TanStack Start does well. A plain anchor works before JavaScript loads, works when JavaScript fails, and is what a screen reader and a crawler already understand. Fast takes the anchor and adds interception, and pays for it by having no typed destinations and by needing explicit prefetch registration.

TanStack Start's typed navigation is the strongest feature in this table. `navigate({ to: "/riff/$id", params: { id } })` fails to compile if the route does not exist or the param is missing. In Fast, `navigate("/rif/7")` is a runtime 404.

Next's `middleware.ts` runs guards on the server for every request including the first, which is a stronger position than a client-side guard. Fast's guards are client-side, and the server-side equivalent is a check inside the route handler.

## Examples

Preserving a redirect target through sign-in:

```tsx
const next = compute(() => url.query.next ?? "/");
async function submit() {
  await login(credentials);
  navigate(next.value);
}
```

Reading dynamic params in a page:

```tsx
// routes/riff/[id].tsx
const riff = query(() => fetch(`/api/riffs/${url.params.id}`).then((r) => r.json()), {
  key: "riff",
});
```

A tab bar driven by the query string, so tabs are linkable and survive a reload. A [`searchParam()`](/docs/routing/search-params) writes the key without a navigation, and `history: "push"` lets Back return to the previous tab:

```tsx
const tab = searchParam("tab", { default: "all", history: "push" });

<For each={["all", "following", "hot"]}>
  {(name) => (
    <button
      key={name}
      className={compute(() => (tab.value === name ? "tab active" : "tab"))}
      onClick={() => (tab.value = name)}
    >
      {name}
    </button>
  )}
</For>;
```

Showing the outgoing route during a slow navigation:

```tsx
<Show when={compute(() => url.pending)}>
  <p className="navigating">Loading {compute(() => url.to ?? "")}…</p>
</Show>
```
