---
title: "Loaders"
---

# Loaders

A page's data, loaded on the server per request and handed to the page as `data`.

## API

```ts
import type { LoaderArgs, PageProps } from "./$types";

export async function loader(args: LoaderArgs): Promise<T | Response>;
//   args.params   typed from the file path
//   args.url      the request URL (pathname, searchParams)
//   args.query    Record<string, string>
//   args.request  the incoming Request (cookies, headers)
//   args.locals   {} today; PRD-70 fills it from middleware

export default function Page({ data, params }: PageProps<typeof loader>) {}
```

On an SSR page the loader runs on every request, is awaited before rendering, and its return value travels to the browser as JSON in `#fast-state`. Return a `Response` instead of data to answer for the page (a redirect), or `throw error(404, "No such user")` to answer with that status: a full page load gets a plain status page, a client navigation's fetch gets `{ error }` JSON with the status, and the router then loads the URL in full. Method handlers and a socket's `upgrade` answer `error(status)` the same way. On a cached page the loader is part of what is cached: a `"static"` page runs it once per path, at `fast build` for each `params()` path (with that path's params) or on the first request otherwise, and an `"isr"` or `"ppr"` page runs it once each time the cache is filled. A cache hit runs neither the loader nor the render, and the cached HTML still carries the data. A static page's loader gets `query: {}` and a `request` and `url` without the search part, because a static page is one per path. A cached page whose loader or render reads the request (a header such as `Cookie` or `Authorization`, `Fast.server.cookies`, the session, anything a middleware put on `Fast.server`) is never cached: that request is rendered like SSR with `X-Fast-Cache: BYPASS` and `Cache-Control: private, no-store`, and `fast dev` warns once. See [ISR, PPR and static](/docs/rendering/isr-ppr-static). A `loader` needs a default export in the same file. It never reaches the client bundle.

## Why

Data that depends on the request (the URL's params, the visitor's session) belongs in a function called per request. A loader is one, and because it only runs on the server it can read the database directly. Its data is per request and is what it returns: a loader cannot hand data to the page through a module-level `state()` or `store()`, because on the server those ignore writes. See [server and shared state](/docs/reactivity/server-and-shared-state).

## How to use

```tsx
// routes/articles/[slug].tsx
import type { LoaderArgs, PageProps } from "./$types";

export async function loader({ params, request }: LoaderArgs) {
  return articleForRequest(params.slug, request);
}

export default function Article({ data }: PageProps<typeof loader>) {
  return <h1>{data.article?.title}</h1>;
}
```

On a client navigation the router fetches the next page's data (from `/__fast/data/<path>`, see [navigation](/docs/routing/navigation)) before rendering it. Moving between two URLs of the same route, `/articles/a` to `/articles/b` or a query change, remounts the page with fresh data. Values cross as JSON: a `Date` arrives as its ISO string on both server and client, and a value JSON cannot hold (a `BigInt`) fails naming the route.

## Compared with

|                     | Fast                         | Next.js App Router     | Remix                            |
| ------------------- | ---------------------------- | ---------------------- | -------------------------------- |
| Where data loads    | `loader` export, per request | async server component | `loader` export                  |
| Typed into the page | `PageProps<typeof loader>`   | props of the component | `useLoaderData<typeof loader>()` |
| Client navigation   | fetches the loader's JSON    | RSC payload            | fetches the loader's JSON        |

## Examples

`apps/starters/blog/routes/articles/[slug]/index.tsx` and `routes/drafts/index.tsx` (session-aware loaders); `tests/e2e/fixture-app/routes/loader/[id].tsx` (params, query, a `Date`, remount on navigation).
