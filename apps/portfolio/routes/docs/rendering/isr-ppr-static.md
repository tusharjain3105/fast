---
title: "ISR, PPR and static"
---

# ISR, PPR and static

Three ways to avoid rendering a page on every request, chosen by what the page file exports. A page that exports no `renderMode` is resolved for you: static when it reads nothing from the request and loads no data, SSR otherwise. See [static by default](/docs/rendering/static-by-default).

## API

A page picks its mode with exports read by `fast dev`, `fast build` and `fast start`:

```ts
// routes/<page>.tsx
export const renderMode: "ssr" | "static" | "isr" | "ppr"; // default: resolved, static or ssr
export const revalidate: number; // isr only, seconds; default 60; 0 = never cached
// the header caps it at a year: Infinity is s-maxage=31536000
export function params(): Array<Record<string, string>> | Promise<Array<Record<string, string>>>;
// static or undeclared: the paths `fast build` pre-renders
export const pprPatchDelay: number; // ppr only, milliseconds before the holes are patched; default 0
export const hydrate: boolean; // any mode; default true; false sends the page with no client script
```

| `renderMode`  | Renders                                                                                       | Cache key                                                                                              | Served from cache                                                         |
| ------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| None declared | As `"static"` when [resolved](/docs/rendering/static-by-default) static, otherwise as `"ssr"` | As the resolved mode                                                                                   | As the resolved mode                                                      |
| `"ssr"`       | Every request                                                                                 | None                                                                                                   | Never                                                                     |
| `"static"`    | Once per path: at `fast build` for each `params()` path, otherwise on the first request       | The path. The query string is ignored: the loader gets `query: {}` and a `url` without its search part | Until the server restarts (or, in `fast dev`, until a route file changes) |
| `"isr"`       | On the first request, then in the background once the copy is older than `revalidate`         | The path plus the query string, parameters sorted                                                      | Within `revalidate` seconds, then stale while the new copy renders        |
| `"ppr"`       | The shell once, the `<Dynamic>` holes every request                                           | The path plus the query string, parameters sorted                                                      | The shell only                                                            |

The holes render in the page request's own scope, so a stylesheet a hole adds to `Fast.server.styles` lands in the page's collected styles, alongside the shell's.

`<Dynamic fallback={...}>` marks a region of a PPR page as per-request:

```ts
import { Dynamic } from "@fast/core";

interface DynamicProps {
  children?: Node | (() => Node);
  fallback?: Node | (() => Node);
}
```

In the shell it renders the fallback inside `<div data-dynamic-id="dN">` and never runs its children. Per request the server renders the children and appends an inline script that swaps them in, in the same response, marks each patched hole `data-dynamic-ready` and dispatches a `fast:dynamic` event on `document`.

**Pages in these modes are interactive.** A static, ISR or PPR page boots the client app and hydrates like an SSR page, in `fast dev` and `fast start`: event handlers, `query()`, synthetic events and `bind:` work, and a link out of the page is a client navigation (in `fast start`, as for SSR pages, a full page load). Hydration adopts the cached HTML; it does not render the page again, so the HTML a visitor was served stays on screen. On a PPR page the shell hydrates first and each `<Dynamic>` hole hydrates in place once it is patched in, on its own like a navigation partial: the ids inside a hole are numbered from zero, apart from the shell's. A hole held back by `pprPatchDelay` hydrates when the patch lands.

Text the page computes differently in the browser keeps the server's value. A static page printing `new Date().toISOString()` shows the time it was rendered, not the time it was hydrated; only reactive values (a `state`, a `compute`) update after hydration.

`export const hydrate = false` sends a page with no client script at all: no boot module, no import map in `fast dev`, nothing to hydrate. Its handlers never run. On a PPR page the inline script that patches the holes in still runs, since without it the holes would show their fallback forever. In `fast start` the root of a hydrated static, ISR or PPR page carries `data-fast-hydrate`, which tells the built client entry to hydrate rather than mount.

Every cached page response carries two headers:

| Mode                                       | `X-Fast-Cache`                 | `Cache-Control`                                               |
| ------------------------------------------ | ------------------------------ | ------------------------------------------------------------- |
| `"static"`                                 | `HIT` or `MISS`                | `public, max-age=0, must-revalidate`                          |
| `"isr"`                                    | `HIT`, `STALE` or `MISS`       | `public, s-maxage=<revalidate>, stale-while-revalidate=86400` |
| `"isr"`, `revalidate = 0`                  | `MISS`                         | None, as SSR                                                  |
| `"ppr"`                                    | `HIT` or `MISS`, for the shell | None: the holes make every response per-request               |
| Any cached mode, the fill read the request | `BYPASS`                       | `private, no-store`                                           |
| `"ssr"`                                    | None                           | None                                                          |

A response that sets a cookie (a middleware, an auth session) gets `Cache-Control: private, no-store` instead, whatever its mode.

**The BYPASS rule.** A cached page is filled once and served to everyone, so the fill must not depend on who asked. While a static, ISR or PPR page fills the cache, Fast records what its loader and its render read from the request: any header (`Cookie` and `Authorization` included, also through `request.clone()`, `fetch(request)` or `new Request(request)`), and every key of `Fast.server` except its stylesheet set: cookies, headers, the session, the user, the locale, and any field a middleware added. A cookie the fill writes counts too: it belongs to the visitor who asked. The request URL is not a read, a key the fill set itself is not a read when it reads it back, and logging `Fast.server` is not a read. If the fill read anything, its result is not cached: the request is rendered like SSR and answered with `X-Fast-Cache: BYPASS` and `Cache-Control: private, no-store`. `fast dev` prints one warning naming the page, what it read and the fix; `fast start` prints one line per page, the first time it goes BYPASS. On a PPR page the shell and the loader are watched (the holes are per-request by design), and after a BYPASS the holes render from this request's data, never from a cached copy. A background ISR regeneration that reads the request drops the entry and prints a warning, so the next request is a cache miss that fills again and comes back BYPASS. A read that arrives after the fill has finished (work the loader left running) is reported by `fast dev`. The fix is `renderMode = "ssr"` for the page, or moving the per-user parts into a `<Dynamic>` hole whose content reads the request itself.

**The fill's origin.** The URL a fill sees, as `request.url` and as the loader's `url`, never carries the `Host` header the visitor sent. The cache key holds no host, so a fill that rendered `url.origin` into a link would otherwise hand one visitor's host to everyone. A fill sees `server.origin` from `fast.config.ts` instead, or, when it is not set, the origin the server listens on (`http://localhost:3000` for `fast start` on port 3000, in dev too), so a loader that fetches its own server still reaches it; the path and, on ISR and PPR pages, the query are the request's own. Set it to the public origin when a cached page renders absolute URLs:

```ts
// fast.config.ts
export default { server: { origin: "https://example.com" } };
```

Keying the cache by host instead would let any client fill an entry per made-up host. Pages rendered per request (`"ssr"`) and PPR holes see the real request URL.

Static pages, ISR pages and PPR shells are cached apart, and each cache keeps at most `cache.maxEntries` pages (default 1000), evicting the least recently used. Set it in `fast.config.ts`; a positive integer, and a very large value is the way to switch the bound off:

```ts
// fast.config.ts
export default { cache: { maxEntries: 5000 } };
```

The functions under the page exports are exported from `@fast/core` for code that renders outside the route pipeline:

```ts
import {
  _clearISRCache,
  buildStaticPages,
  handleISRRequest,
  type ISRCacheStatus,
  type ISRResult,
  patchDynamicHoles,
  renderPPRHoles,
  renderPPRShell,
  renderStaticPage,
  type StaticBuildOptions,
  type StaticBuildResult,
} from "@fast/core";

function handleISRRequest(
  cacheKey: string,
  revalidate: number, // seconds; 0 or less renders every time and stores nothing
  renderFn: () => Promise<string>,
): Promise<ISRResult>;
interface ISRResult {
  html: string;
  cacheStatus: ISRCacheStatus;
  headers: Record<string, string>;
}
type ISRCacheStatus = "miss" | "hit" | "stale";

function renderPPRShell(factory: () => Node | Promise<Node>, ctx?: RenderOptions): Promise<string>;
function renderPPRHoles(
  factory: () => Node | Promise<Node>,
  ctx?: RenderOptions,
): Promise<Map<string, string>>;
// ctx takes what renderToString takes: styles, state, cookies, headers, request.
function patchDynamicHoles(root: Element, holes: Map<string, string>): void;

function buildStaticPages(
  routes: RouteConfig[],
  options: { outputDir: string },
): Promise<StaticBuildResult[]>;
function renderStaticPage(urlPath: string, factory: () => Node | Promise<Node>): Promise<string>;
```

## Why

The three answer different questions.

**Static** is for pages whose content changes when you deploy: marketing pages, documentation, a changelog. Rendering them per request is pure waste, and rendering them at build time means `fast start` serves a file. One file per path is also why a static page ignores the query string: `/docs?ref=x` is the same file as `/docs`. A page that varies by query is an ISR or SSR page.

**ISR** is for pages that change on their own schedule, not on yours: a feed, a product page, an article with a comment count. Rebuilding the whole site on every change does not scale, and rendering per request throws away work that was valid a second ago. ISR keeps a cached render and revalidates after `revalidate` seconds, serving the stale copy while the new one renders, so no request waits for a rebuild. `STALE` is a distinct status from `HIT` so you can see that happening. The key includes the query string, so `/search?q=a` and `/search?q=b` are two entries, and sorting the parameters keeps `?a=1&b=2` and `?b=2&a=1` one.

**PPR** is for pages that are mostly the same for everyone and partly per-request: a product page with a "your recent views" strip, a feed with a signed-in header. PPR renders the shared part once and leaves the per-request part as a hole.

The `<Dynamic>` boundary is explicit rather than inferred. A framework could try to work out which parts of a tree depend on the request, and getting that wrong means either leaking one user's data into another's cache or losing the caching entirely. Making the developer draw the line means the failure mode is a hole you forgot to mark, which shows up as stale content rather than as a data leak.

The headers exist so a CDN can do the same caching the server does, and so you can see it from curl. The `Set-Cookie` downgrade is the one thing a CDN cannot be trusted to work out: a cached response with one visitor's session cookie in it is served to the next visitor.

Caching is about where the HTML comes from, not about whether the page works. A cached page hydrates like any other, because since hydration adopts the server DOM instead of rendering it again, hydrating a cached page leaves the cached HTML exactly as it was sent. Holes hydrate on their own because their HTML comes from a different render than the shell's; numbering their ids apart keeps the two from colliding. `hydrate = false` exists for the page that really is a document, where shipping the client app is pure cost.

The bound exists because the key includes the query string. Without one, every distinct query a crawler or an attacker sends is a page held in memory forever.

A render that throws is never cached. On a first render the request gets the normal error page and the next request tries again. When a background regeneration throws, the stale copy stays in the cache, the error is logged, and the next request retries. When a regeneration's loader answers instead (a redirect, a 404, an `error()`), the entry is dropped and the next request gets that answer live: a page that is gone stops being served.

A client navigation to a cached page asks for its loader data alone (at `/__fast/data/<path>`). A pre-rendered static page with no middleware covering it is served by `fast start` as a static Response from Bun's router, its `Cache-Control` and `X-Fast-Cache` headers included, and Bun adds an `ETag` and answers `If-None-Match` with a `304`. On a cache hit that data comes from the cache, so the navigation does not run the loader either. The data in the page is recorded for the cache key's form of the URL (the path for static, the path plus sorted query for ISR and PPR), and the browser compares its own URL in the same form, so `/search?b=2&a=1` adopts data rendered for `/search?a=1&b=2`.

## How to use

An ISR page:

```tsx
// routes/feed/index.tsx
export const renderMode = "isr";
export const revalidate = 300;

export default function Feed(): Node {
  return <FeedList />;
}
```

A static page with a parameter, pre-rendered by `fast build` for each path `params()` returns:

```tsx
// routes/docs/[slug].tsx
export const renderMode = "static";

export function params(): Array<{ slug: string }> {
  return docSlugs.map((slug) => ({ slug }));
}

export default function Doc({ slug }: { slug: string }): Node {
  return <DocBody slug={slug} />;
}
```

Without the `renderMode` line the page is still pre-rendered for each path when it reads nothing from the request and loads no data; declaring `"static"` pre-renders it even with a `loader`, which then runs once per path at build, and documents the choice.

A PPR page, with the per-request part marked:

```tsx
// routes/products/[id].tsx
import { Dynamic } from "@fast/core";

export const renderMode = "ppr";

export default function ProductPage(): Node {
  return (
    <article>
      <ProductDetails /> {/* in the shell, cached */}
      <Dynamic fallback={<div className="skeleton" />}>
        <RecentlyViewed /> {/* a hole, rendered per request */}
      </Dynamic>
    </article>
  );
}
```

A static page that ships no JavaScript:

```tsx
// routes/legal/terms.tsx
export const renderMode = "static";
export const hydrate = false;

export default function Terms(): Node {
  return <TermsText />;
}
```

The caveats:

- A `loader` on a cached page is cached with it: a static page runs it once per path (at `fast build` for each `params()` path), an ISR or PPR page once per cache fill. A cache hit runs neither the loader nor the render. A loader that answers with a redirect or `error()` is never cached. At `fast build`, a loader that throws, redirects or errors skips that path with a warning, the build lists every skipped path at the end, and the server answers those paths live.
- A cached page whose loader or render reads the request is not cached at all (the BYPASS rule above). A component that reads `Fast.server` belongs inside a `<Dynamic>` on a PPR page, where the holes are rendered per request.
- Module-level state cannot poison a cache: on the server a `state()` or `store()` holds its initial value (writes are ignored), so a fill renders the same value for everyone. Under `server: { constantState: false }` that no longer holds, and module state is not a request read, so the BYPASS rule does not see it. See [server and shared state](/docs/reactivity/server-and-shared-state).
- A static page is one per path: its loader and its components see the URL without its query, even when the request that filled the cache carried one.
- **Flows.** A flow's `use()` reads the visitor's run (its cookie, or the signed-in user), so it is a request read too: a static or ISR page that calls it goes BYPASS (`X-Fast-Cache: BYPASS`, `Cache-Control: private, no-store`), whatever the flow's `per`, and `fast dev` warns once with the `<Dynamic>` fix. The page stays correct, it is just not cached. There is no "render the first step at build time" mode: a visitor on a later step would see the first one flash on every refresh. On a PPR page, render the flow inside a `<Dynamic>` hole; the shell stays cached and the hole renders the visitor's current step on every request:

  ```tsx
  export const renderMode = "ppr";

  export default function Login(): Node {
    return (
      <Layout>
        <Dynamic fallback={<LoginSkeleton />}>
          <LoginSteps /> {/* calls login.use() */}
        </Dynamic>
      </Layout>
    );
  }
  ```

  `fast build` leaves a static page that uses a flow to the server, rendered per request. A prebuilt export with no Fast server behind it (`buildStaticPages()`) cannot run a flow's events, timers or effects, so a page that calls `use()` fails it with `FLOW_PREBUILT`, naming the flow: render the page with `renderMode = "ssr"`, or put the flow in a `<Dynamic>` hole of a `"ppr"` page. See [flows](/docs/server/flows).

- Keep anything user-specific inside a `<Dynamic>`. A signed-in username in a PPR shell, or anywhere on a static or ISR page, is a cache poisoning bug, and it will be served to the next visitor.
- Hydration keeps the cached text. Anything that should differ per visitor or per moment belongs in a `<Dynamic>` hole, or in reactive state that changes after load.
- The file `fast build` pre-renders for a static page holds the page inside its `_layout`, as the server renders it, so the client can hydrate it.
- The caches live in the server process. `fast dev` clears them whenever a route file changes; under `fast start` they last until the process restarts. There is no on-demand invalidation of a single path.
- `revalidate` is read as a number. A missing or non-number value is 60; `0` means the page renders on every request, as SSR.

## Compared with

|                                    | Fast                                                                                            | Next.js                                                                        | Astro                                                            | TanStack Start                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------- |
| Choosing a mode                    | Resolved per page (static when it needs nothing from the request), or `export const renderMode` | `export const dynamic`, `revalidate`, and what the page reads                  | The default is static; `export const prerender = false` per page | Per-route prerender config      |
| Static paths                       | `export function params()`                                                                      | `generateStaticParams`                                                         | `getStaticPaths`                                                 | Prerender config, link crawling |
| ISR                                | `export const revalidate`, TTL only                                                             | `export const revalidate`, plus on-demand `revalidatePath` and `revalidateTag` | Not built in. Adapter or CDN caching                             | Not built in                    |
| PPR                                | `<Dynamic>`, holes inlined in the same response                                                 | `<Suspense>` marks the holes, which stream in                                  | Server islands, fetched after the page                           | Not built in                    |
| Cache headers                      | `X-Fast-Cache`, mode-derived `Cache-Control`                                                    | `x-nextjs-cache`, mode-derived `Cache-Control`                                 | Yours to set                                                     | Yours to set                    |
| Streaming                          | No                                                                                              | Yes                                                                            | Server islands load after the shell                              | Yes                             |
| Client JavaScript on a cached page | Hydrates by default; `export const hydrate = false` sends none                                  | Hydrates its client components                                                 | None by default; each island opts in                             | Hydrates                        |

Next is well ahead here, and it is worth being plain about that. Its ISR has on-demand invalidation by tag and by path, so a CMS webhook can expire exactly the affected pages; Fast's ISR is TTL-only, so a change waits out the TTL or a restart. Next streams PPR holes into the response as they resolve, so the shell reaches the browser before the slowest hole is done; Fast renders every hole before it sends anything, then inlines them, so the response waits for the slowest hole.

Astro's server islands are the closest analogue to `<Dynamic>`: a static page with marked regions. The difference is that Astro fetches each island in a second request from the browser, and Fast fills the holes in the first response.

## Examples

Watching ISR from curl:

```bash
curl -sI localhost:3000/feed | grep -i -E 'x-fast-cache|cache-control'
# x-fast-cache: MISS
# cache-control: public, s-maxage=300, stale-while-revalidate=86400
curl -sI localhost:3000/feed | grep -i x-fast-cache   # HIT, then STALE after 300 seconds
```

A feed page where only the viewer's own reaction is per-request:

```tsx
<article>
  <RiffBody riff={riff} />
  <Dynamic fallback={<ReactionSkeleton />}>
    <YourReaction riffId={riff.id} />
  </Dynamic>
</article>
```

A PPR hole with a handler, which works once the hole is patched in:

```tsx
function LikeButton(): Node {
  const likes = state(0);
  return <button onClick={() => likes.value++}>{likes.value}</button>;
}

<Dynamic fallback={<p>Loading</p>}>
  <LikeButton />
</Dynamic>;
```

A page that must never be cached but wants to stay in ISR mode for later:

```tsx
export const renderMode = "isr";
export const revalidate = 0; // rendered on every request, no Cache-Control
```

ISR outside the route pipeline, in a method handler:

```ts
import { type Ctx, handleISRRequest, renderToString } from "@fast/core";

export async function GET({ url }: Ctx): Promise<Response> {
  const { html, headers } = await handleISRRequest(url.pathname, 300, () =>
    renderToString(ArticlePage),
  );
  return new Response(html, { headers: { ...headers, "Content-Type": "text/html" } });
}
```

What `fast dev` prints for a cached page whose loader reads a cookie:

```text
[cache] routes/me/index.tsx has renderMode "isr" and read header "cookie" while filling the cache, so it is not cached (X-Fast-Cache: BYPASS). Use renderMode "ssr", or move per-user parts into <Dynamic>.
```

Clearing the ISR cache in a test:

```ts
import { _clearISRCache } from "@fast/core";
_clearISRCache();
```
