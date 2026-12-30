---
title: "Export-based routing"
---

# Export-based routing

One file can serve an HTML page and a JSON API at the same URL. The request decides which.

## API

```ts
// routes/users/[id].tsx
import { route } from "@fast/core/server";
import { z } from "zod";

export default function Page() {} // the page: a default export
export const title = "…"; // the document title, on every load

const Params = z.object({ id: z.string() });
export const GET = route({ params: Params }, ({ params }) => findUser(params.id)); // params.id: string
export const POST = route(
  { params: Params, body: z.object({ name: z.string() }) },
  ({ params, body }) => renameUser(params.id, body.name),
);
// PUT, PATCH, DELETE, HEAD, OPTIONS likewise

export const path = "/u/[id]"; // optional: serve this file at another URL
```

```ts
import { getRequestType, type RequestType } from "@fast/core/server";

getRequestType(request): "html" | "api" | "nav"
```

Discrimination order:

| Check                                       | Result                                                                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Fast-Nav: 1`                             | `nav`, a client-side navigation wanting a JSON partial (the client asks at `/__fast/nav/<path>`, which the server answers as the page's path with this header) |
| `Sec-Fetch-Dest` present and `document`     | `html`                                                                                                                                                         |
| `Sec-Fetch-Dest` present and anything else  | `api`                                                                                                                                                          |
| No `Sec-Fetch-Dest`, `Accept` includes JSON | `api`                                                                                                                                                          |
| Otherwise                                   | `html`                                                                                                                                                         |

A method with no matching export returns `405` with an `Allow` header listing what the file does export. A file with a `GET` export, or a page, also lists `HEAD`, because `GET` answers `HEAD` when the file has no `HEAD` export of its own.

`export const path` must be a string literal starting with `/`, built from plain segments, `[name]` params and one trailing `[...name]` catch-all, the same syntax as file and folder names. The old `:name` and `*name` forms stop startup with the bracket form to use. Two files that resolve to the same URL may split capabilities (one the page, one the `GET`), but two pages, two handlers for one method, or two spellings of the same params fail at startup naming both files.

A `_`-prefixed file or folder is never a route, so the override is also how a URL starting with `_` is served: `export const path = "/_health"` in `routes/health.ts`. Paths starting with `/__` are reserved for Fast's dev tools. See [routing](/docs/routing/introduction).

`fast dev` and `fast build` write `.fast/routes.d.ts`, a route map keyed by file path (`/users/[id]`) or by the `path` override, and a `./$types` module for every route, so a route file types itself without writing its path:

```tsx
// routes/users/[id].tsx
import type { Ctx, LoaderArgs, PageProps } from "./$types";

export async function GET({ params }: Ctx) {} // params.id: string
export async function loader({ params }: LoaderArgs) {} // same
export default function User({ data, params }: PageProps<typeof loader>) {}
```

`./$types` exports `Params`, `Ctx`, `LoaderArgs`, `PageProps<typeof loader>` and `Route`, with `params` from the file path or from `export const path` when there is one: `[id]` is a string, `[...rest]` a `string[]`. The files live in `.fast/types/`, mirrored over the project by one tsconfig entry, which every scaffolded app has:

```json
{ "compilerOptions": { "rootDirs": [".", ".fast/types"] } }
```

So `tsc`, `bun run check` and the editor all resolve it once it has been written: `fast dev` and `fast build` keep it current, and `fast types` writes it (with `.fast/routes.d.ts`) and exits, for a fresh checkout or a CI job before `tsc`. A scaffolded app runs it after install and has it as `bun run types`. `./$types` is one module per folder. When the route files of a folder take different params (`index.tsx` beside `[id].tsx`), it names the per-file modules instead, and each file imports its own: `./[id].$types`, `./index.$types`. Every route file has one, whatever its folder holds.

For code outside a route file, such as a shared helper, `Ctx<"/users/[id]">` and `LoaderArgs<"/users/[id]">` from `@fast/core` take the route's key and accept only keys in the map. Plain `Ctx`, or no annotation at all, keeps working.

`RoutePath` from `@fast/core` is the union of those keys (`"/" | "/users/[id]" | ...`), any string before the map is written. It types a pattern, not a URL with its params filled in. To link to a route, use [`routes`](/docs/routing/linking-with-routes): `routes.users.id({ id })` builds `/users/<id>` from the same map, and its static values are assignable to `RoutePath`.

### Route exports

Every export Fast reads from a route file. `P` is the route's key in the map.

| Export          | Type                                        | Default                                                                              | What it does                                                                                                                          |
| --------------- | ------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `default`       | component                                   | none, no page                                                                        | The page. A file without one serves no HTML.                                                                                          |
| `GET`           | `(ctx: Ctx<P>) => unknown`                  | none, 405 with an Allow header                                                       | Answers GET requests to the URL. Return a Response, or data sent as JSON.                                                             |
| `POST`          | `(ctx: Ctx<P>) => unknown`                  | none, 405 with an Allow header                                                       | Answers POST requests to the URL. Return a Response, or data sent as JSON.                                                            |
| `PUT`           | `(ctx: Ctx<P>) => unknown`                  | none, 405 with an Allow header                                                       | Answers PUT requests to the URL. Return a Response, or data sent as JSON.                                                             |
| `PATCH`         | `(ctx: Ctx<P>) => unknown`                  | none, 405 with an Allow header                                                       | Answers PATCH requests to the URL. Return a Response, or data sent as JSON.                                                           |
| `DELETE`        | `(ctx: Ctx<P>) => unknown`                  | none, 405 with an Allow header                                                       | Answers DELETE requests to the URL. Return a Response, or data sent as JSON.                                                          |
| `HEAD`          | `(ctx: Ctx<P>) => unknown`                  | the page, else `GET` with no body, else 405 with an Allow header                     | Answers HEAD requests to the URL. Return a Response, or data sent as JSON.                                                            |
| `OPTIONS`       | `(ctx: Ctx<P>) => unknown`                  | none, 405 with an Allow header                                                       | Answers OPTIONS requests to the URL. Return a Response, or data sent as JSON.                                                         |
| `socket`        | `defineSocket({...})`                       | none, no WebSocket                                                                   | A WebSocket at the URL, typed for `socket(path)` in the browser.                                                                      |
| `loader`        | `(args: LoaderArgs<P>) => data or Response` | none, the page gets no data                                                          | Loads the page's data on the server, for a full load and each client navigation. Needs a default export in the same file.             |
| `timeout` | number or false | `server.timeout` | Overrides the request deadline in milliseconds for this route. |
| `path`          | string literal, `"/u/[id]"`                 | the file path                                                                        | Serves the file at another URL.                                                                                                       |
| `navigation`    | `"server"` string literal                   | client rendering                                                                     | `server`: a client navigation fetches a server-rendered partial instead.                                                              |
| `renderMode`    | `"ssr"`, `"static"`, `"isr"` or `"ppr"`     | resolved: `"static"` when the page needs nothing from the request, `"ssr"` otherwise | How and when the page is rendered and cached. A declared mode always wins.                                                            |
| `revalidate`    | number, seconds                             | `60`                                                                                 | ISR: how long a cached page is served before it is rendered again in the background. 0 never caches.                                  |
| `pprPatchDelay` | number, milliseconds                        | `0`                                                                                  | PPR: the delay before the dynamic holes are patched in.                                                                               |
| `hydrate`       | boolean                                     | `true`, the page boots the client and hydrates                                       | `false`: the page is sent with no client script, so nothing in it is interactive.                                                     |
| `params`        | `() => Params[]` or a Promise of one        | none, one render of the bare path                                                    | Static and undeclared pages: the param sets `fast build` resolves and pre-renders. Without it, an undeclared page with params is ssr. |
| `title`         | string, or `(params, { data }) => string`   | the nearest layout `title`, then the config `title`, then `"Fast App"`               | The document title, in the served HTML on every load and set on every client navigation. A function gets the loader result as `data`. |
| `titleTemplate` | string with exactly one `%s`                | none, titles are not wrapped                                                         | Read from a `_layout`: wraps the title of every page beneath it, inner layouts first, then the config `titleTemplate`.                |
| `description`   | string, or `(params, { data }) => string`   | the nearest layout `description`, then `seo.description`                             | With a `seo` block: the meta and Open Graph description, in the served HTML and on client navigation. Read from a `_layout` too.      |
| `image`         | string, or `(params, { data }) => string`   | the nearest layout `image`, then `seo.image`                                         | With a `seo` block: the `og:image` social preview, a path in `public/` or an http or https URL. Read from a `_layout` too.            |
| `sitemap`       | `false`                                     | listed, for a static path or each `params()` set                                     | `false`: the page is left out of the generated `sitemap.xml`.                                                                         |
| `csrf`          | `false`                                     | checked, a form or untyped request needs the visitor's token                         | `false`: this route's handlers take unsafe requests without a CSRF token, for a webhook whose sender has none.                        |
| `guard`         | `GuardFn`                                   | none                                                                                 | Deprecated: Studio shows it, but file routes never run it. Use a `_middleware.ts`.                                                    |

A page that exports no `renderMode` is resolved by `fast build` and `fast dev`, and the route table `fast build` prints says which mode each page got and why: see [static by default](/docs/rendering/static-by-default).

A module-level `query()` export is read too, under any name: the server awaits it before rendering and hands its result to the browser. It runs once per request, under `fast dev` and `fast start` alike, with that request's `url`. See [server and shared state](/docs/reactivity/server-and-shared-state). Any other export is the file's own helper.

The `Route` type lists the same exports, each with its default and an example in its JSDoc. Annotations are opt-in, per export:

```ts
import type { Route } from "@fast/core";

export const renderMode: Route["renderMode"] = "isr";
export const revalidate: Route["revalidate"] = 300;
export const HEAD: Route<"/users/[id]">["HEAD"] = () => new Response(null, { status: 204 });
```

`Route<P>` types `params` for the handlers, the loader, `title` and `params` from the route map, as `Ctx<P>` and `LoaderArgs<P>` do. Under the default `validation: "required"`, a handler that reads `params`, `query`, `headers` or `body` is written with [`route()`](/docs/server/validation) instead, and its input is typed from the schema; `Route<P>` and `Ctx<P>` type the handlers that read none, and every handler under `validation: "optional"`.

Do not annotate a loader with `Route<P>["loader"]`. The annotation replaces the loader's own return type with `unknown`, so `PageProps<typeof loader>` types `data` as unknown. Type its argument instead: `loader({ params }: LoaderArgs)`, with `LoaderArgs` from `./$types`.

Without any annotation, `.fast/routes.d.ts` still checks each route file against `Route<its path>`, so `tsc` and the editor flag `export const revalidate = "60"` or `export const renderMode = "fast"`. The error is reported in `.fast/routes.check.ts`, on the line for that route, and names the file and the export. The check lives there, in a `.ts` file the declaration file references, because `skipLibCheck` skips a `.d.ts`. A handler may also take the looser `RouteHandlerContext`.

`fast dev` and `fast build` warn once when an export is one edit away from a route export, since Fast would ignore it silently. A case change alone warns only for `renderMode`, `revalidate`, `pprPatchDelay` and `navigation`, and for the lowercase methods `get`, `post`, `put`, `patch` and `delete`; `Loader`, `Title`, `head` and `options` are left alone as ordinary names. A file whose only exports are misspelled methods warns too:

```
[routes] routes/blog.tsx exports renderMod, which Fast does not read. Did you mean renderMode?
```

Exports starting with `_`, type-only exports and `query()` exports never warn. A page that exports `titleTemplate` warns too, since only a `_layout`'s is read:

```
[routes] routes/about.tsx exports titleTemplate, which only applies in a _layout. Move it to a _layout.tsx, or export title instead.
```

`routes: { warnUnknownExports: false }` in `fast.config.ts` turns both warnings off.

### Page titles

`title` is the document title wherever the page is shown: in the HTML of a direct load or a refresh, in a server navigation partial, and on every client navigation. Layouts and `fast.config.ts` shape it:

```ts
// fast.config.ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  title: "Riffline", // the fallback when nothing else sets one; never templated
  titleTemplate: "%s | Riffline", // the outermost wrapper; false turns every template off
});
```

```tsx
// routes/account/_layout.tsx
export const titleTemplate = "%s - Account"; // wraps every page beneath it
export const title = "Overview"; // default for pages that export none

// routes/account/orders/[id].tsx
export const title = (params: { id: string }, { data }: TitleContext<typeof loader>) =>
  `Order ${data.order.number}`;
```

`/account/orders/42` is titled `Order 42 - Account | Riffline`; a page under that layout with no `title` of its own is `Overview - Account | Riffline`; a page outside it with none is `Riffline`. With no config, no layout export and no page `title`, every page says `Fast App`, as before.

The precedence is the page `title`, the nearest layout `title`, the config `title`, then `"Fast App"`. Templates wrap inner layouts first, then the config one. The text is escaped where it is written, so a title from loader data cannot add markup. A `title` function that throws is logged and the next level down is used, so the request still succeeds.

Hydration keeps the title the server wrote. Each client navigation resolves it again in the browser with the same resolver, from the page and layout modules it already has, so a page with no title gets the fallback rather than keeping the last page's.

A `titleTemplate` must contain exactly one `%s`. A literal without one stops `fast dev` and `fast build`, naming the layout, and a computed one stops `fast start`. A computed one that `fast dev` only meets while rendering fails that request, naming the file.

## Why

The starting point was a complaint about ceremony. A URL that is both a page and an endpoint needed a page file and a route file side by side, two files describing one thing, and the split was bookkeeping rather than meaning. PRD-74 finished the job: `page` and `route` are no longer aliases, the URL comes from the file path or `export const path`, and a WebSocket is a `socket` export rather than a `ws.ts` file.

Once the filename stops being the classifier, something has to be, and the exports are already there and already unambiguous. A default export is a page. A `GET` is an endpoint. Both is both, and the only remaining question is which one a given request wants.

`Sec-Fetch-Dest` answers that better than `Accept` does. It is set by the browser, not by the caller, so it cannot be spoofed by a fetch that forgets its headers, and `document` means precisely "the user is navigating here". `Accept` is the fallback for clients that do not send fetch metadata, which in practice means `curl`, older browsers, and server-to-server calls. The order matters: checking `Accept` first would misroute a browser navigation, because browsers send an `Accept` header that lists both HTML and other types.

The `405` with an `Allow` header is a small thing that was a real bug before. Without it, `PUT /hashtags` returned the HTML page with a `200`, which is a confusing way to tell an API client it used the wrong verb.

## How to use

```tsx
// routes/hashtags.tsx
export const title = "Hashtags";

export default function HashtagsPage() { ... }

export async function GET() {
  return json(await listHashtags(db));
}

export const POST = route(
  { body: z.object({ tag: z.string().trim().toLowerCase().min(1).max(50) }) },
  async ({ body, request }) => {
    const user = await requireUser(request);
    return json(await followHashtag(db, user, body.tag), 201);
  },
);
```

Now `/hashtags` serves the page to a browser and JSON to a `fetch`, `POST /hashtags` follows a tag, and `PUT /hashtags` is a 405.

Keep the page and the handlers reading the same domain function, not duplicating logic. The point of one file is that they cannot drift.

If you need to branch on the request type yourself, ask directly:

```ts
import { getRequestType } from "@fast/core/server";

export async function GET({ request }: RouteHandlerContext) {
  if (getRequestType(request) === "nav") return json(partial);
  return json(full);
}
```

Give an old URL to a file without moving it:

```tsx
// routes/legacy-profile.tsx serves /u/123
export const path = "/u/[id]";

export const GET = route({ params: z.object({ id: z.string() }) }, ({ params }) =>
  findUser(params.id),
);
```

## Compared with

|                         | Fast                             | Next.js                                                 | Astro                           | TanStack Start         |
| ----------------------- | -------------------------------- | ------------------------------------------------------- | ------------------------------- | ---------------------- |
| Page and API at one URL | Yes, one file                    | No. A page and a route file cannot coexist in a segment | No. `.astro` or `.ts`, not both | No                     |
| Classifier              | Exports                          | Filename                                                | File extension                  | Directory plus exports |
| Content negotiation     | Built in, `Sec-Fetch-Dest` first | Manual, inside a handler                                | Manual                          | Manual                 |
| Wrong method            | 405 with `Allow`                 | 405                                                     | 404 or 405 depending on setup   | 405                    |

Next explicitly forbids a page file and a route file in the same segment, and that is the constraint export-based routing removes. The Next answer is to put the API at a different path, which is fine and is what most applications do anyway. Fast's answer is useful when the page and the endpoint genuinely are the same resource, and it is the difference between `/hashtags` plus `/api/hashtags` and just `/hashtags`.

Astro's endpoints are `.ts` files exporting `GET`, `POST` and so on, which is exactly Fast's export convention. The difference is only that Astro cannot pair them with a page in the same file.

The risk in this design is worth naming: one file now has two audiences, and it is easy to write a `GET` that returns data the page never needed, or a page that quietly depends on a handler's shape. Keeping both thin and pushing the work into a domain function is what keeps the file honest.

## Examples

A resource that is browsed and consumed:

```tsx
// routes/riff/[id].tsx
export default function RiffPage() { ... }

const Params = z.object({ id: z.coerce.number().int() });

export const GET = route({ params: Params }, async ({ params }) =>
  json(await findRiff(db, params.id)),
);

export const DELETE = route({ params: Params }, async ({ params, request }) => {
  const user = await requireUser(request);
  await deleteRiff(db, user, params.id);
  return new Response(null, { status: 204 });
});
```

An API-only route, which is just a file with no default export:

```ts
// routes/api/auth/login.ts
export const POST = route(
  { body: z.object({ email: z.string().trim().toLowerCase(), password: z.string().min(1) }) },
  async ({ body }) => {
    const user = await signIn(db, body);
    const response = json({ user: { id: user.id, name: user.name } });
    await session.set(response, { userId: user.id });
    return response;
  },
);
```

A page-only route, which is a file with no method exports:

```tsx
// routes/about.tsx
export const title = "About";
export default function AboutPage() {
  return <article>…</article>;
}
```

Verifying the negotiation from a terminal:

```bash
curl -H 'Sec-Fetch-Dest: document' localhost:3000/hashtags   # HTML
curl -H 'Accept: application/json'  localhost:3000/hashtags   # JSON
curl -X PUT localhost:3000/hashtags -i                        # 405, Allow: GET, POST
```
