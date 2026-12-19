---
title: "Routing"
---

# Routing

Files under `routes/` become routes. What a file exports decides whether it is a page, an API route, or both.

## API

File conventions:

| File                                         | Becomes                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `routes/index.tsx`                           | `/`                                                                                                                          |
| `routes/about.tsx`                           | `/about`                                                                                                                     |
| `routes/blog/index.tsx`                      | `/blog`, the same as `routes/blog.tsx`. Only `index` adds no URL segment                                                     |
| `routes/riff/[id].tsx`                       | `/riff/:id`                                                                                                                  |
| `routes/docs/[...slug].tsx`                  | Catch-all. Must be the last segment                                                                                          |
| `routes/_layout.tsx`                         | Wraps every route in that directory and below                                                                                |
| `routes/(auth)/login.tsx`                    | `/login`. A folder named `(name)` is a route group: it adds no URL segment, but its `_layout.tsx` and `_middleware.ts` apply |
| `routes/api/riffs.ts`                        | API route at `/api/riffs`                                                                                                    |
| `routes/live.tsx`                            | A page at `/live`; a `socket` export also upgrades WebSocket connections there                                               |
| `routes/anything.tsx`                        | A route at `/anything`, classified by its exports                                                                            |
| `routes/_ui/button.tsx`, `routes/_draft.tsx` | Not a route: a `_` prefix on a file or folder opts it out                                                                    |

The directory is `routes/` at the app root. To keep routes somewhere else, set `routesDir` in `fast.config.ts`; `fast dev`, `fast build`, `fast start`, Studio and the route map all follow it:

```ts
// fast.config.ts
export default { routesDir: "pages" };
```

An app with `pages/` and no `routes/` (and no `routesDir`) does not start or build. Each command stops with one line naming the fix: `git mv pages routes`, or `routesDir: "pages"`.

Any file or folder whose name starts with `_` is not a route. `_layout.tsx` and `_middleware.ts` have their own meaning; everything else with the prefix is a helper you can keep next to the routes that use it. A URL that starts with `_` still works: give a normally named file a path override.

```ts
// routes/health.ts serves /_health
export const path = "/_health";
export const GET = () => new Response("ok");
```

Paths starting with `/__` are reserved for Fast's dev tools (`/__studio`, `/__fast_hmr`). Do not route there.

Export conventions, which are what actually decide the route's kind:

```ts
export default function Page() {} // an HTML page
export const GET = async (ctx) => {}; // an API route
export const POST = async (ctx) => {}; // one per method: GET POST PUT PATCH DELETE HEAD OPTIONS
export const title = "Join · Riffline"; // page metadata
```

A file exporting both a default and a method handler serves both, and the request decides which. See [export-based routing](/docs/routing/export-based-routing).

A page or a layout returns what any JSX child may be: an element, a string, a number, `null`,
`undefined`, a boolean (which renders nothing), or an array of these. The server render, hydration,
client navigation, a server navigation partial and a static build all render it the same way.

```tsx
export default function Status() {
  return "All systems normal"; // text, escaped
}

export default function Layout({ children }: LayoutProps) {
  return [<nav>...</nav>, children]; // no wrapper element
}
```

Programmatic surface, from `@fast/core`:

```ts
matchRoute, registerRoutes, generateRouteConfig
type RouteConfig, RouteComponent, PageResult, RouteHandler, RouteHandlerContext, HttpMethod, RenderMode
```

`scanRouteHandlers` is on `@fast/core/elysia`, beside the adapter that registers its handlers.

## Why

Two things are unusual here, and both were deliberate choices.

**Filenames are free.** In most file-router frameworks the filename is a keyword and the directory carries the URL. That produces a project where forty files share four names and your editor's tab bar is useless. Fast does not require it. Only `index` adds no URL segment. Any other filename, `page` and `route` included, is a segment; `fast dev` prints a hint for a leftover `page.tsx` or `route.ts`. `routes/explore.tsx` is a route at `/explore`, and the file is called what the feature is called.

**Exports classify, not filenames.** Once filenames are free, something else has to say what a file is, and the exports already do. A default export is a page. A `GET` is an API route. Both is both. That removes the page-file and route-file pairing that otherwise forces two files to describe one URL. A `socket` export upgrades WebSocket connections on the same URL.

The scanner enforces the rules that keep this unambiguous. Two files contributing the same export for the same path is a `RouteTableError` at build time rather than a last-writer-wins surprise. A `.server.ts` file under `routes/` is also an error, because a server-only module cannot be a route.

## How to use

```
routes/
  _layout.tsx           wraps everything
  index.tsx             /
  explore.tsx           /explore
  hashtags.tsx          /hashtags        (page and API in one file)
  riff/[id].tsx         /riff/:id
  api/
    riffs.ts            /api/riffs
  live.tsx              /live            (page and WebSocket)
```

### Route groups

Pages that share a layout do not always share a URL prefix. Sign-in and sign-up want one
centred card, but they live at `/login` and `/signup`, not `/auth/login`. Put them in a
folder whose whole name is in parentheses:

```
routes/
  _layout.tsx           wraps everything
  (auth)/
    _layout.tsx         the centred card, for /login and /signup only
    _middleware.ts      runs for /login and /signup only
    login.tsx           /login
    signup.tsx          /signup
  (app)/
    _layout.tsx         the signed-in shell
    index.tsx           /
    settings.tsx        /settings
```

The rules:

- The group folder is dropped from the URL, and from the route map key: `Route<"/login">`,
  not `Route<"/(auth)/login">`. Groups nest and sit under normal folders:
  `routes/shop/(auth)/login.tsx` is `/shop/login`, `routes/(shop)/(cart)/index.tsx` is `/`.
- Layouts follow the folder, so `/login` renders in `routes/_layout.tsx`, then
  `routes/(auth)/_layout.tsx`. Navigating from `/login` to `/` swaps the `(auth)` layout for
  the `(app)` one and keeps the root layout and its state.
- A group's `_middleware.ts` covers exactly the routes filed under the group (an
  `export const path` file included), not a URL prefix, since the group has none. A URL no
  file in the group serves, such as a 404, does not run it. Middleware in a normal folder
  still covers by URL and runs before any group middleware.
- One URL served from two groups, or from a group and a plain file, stops `fast dev`,
  `fast build` and `fast start` with an error naming both files.
- `export const path` inside a group still wins over the file path, and the group's layouts
  and middleware still apply.
- Only a whole name in parentheses is a group. To serve a literal `/(auth)` URL, give a
  normally named file `export const path`.

Read dynamic segments from the url store:

```tsx
import { url } from "@fast/core";

export default function RiffPage() {
  const riff = query(() => fetch(`/api/riffs/${url.params.id}`).then((r) => r.json()), {
    key: "riff",
  });
  ...
}
```

In an API route the params arrive in the handler context instead, checked against a schema (see [validation](/docs/server/validation)):

```ts
export const GET = route(
  { params: z.object({ id: z.coerce.number().int() }) },
  async ({ params }) => json(await findRiff(db, params.id)),
);
```

## Compared with

|                              | Fast                               | Next.js (App Router)                        | Astro                                    | TanStack Start                                 |
| ---------------------------- | ---------------------------------- | ------------------------------------------- | ---------------------------------------- | ---------------------------------------------- |
| Route source                 | `routes/` directory                | `app/` directory                            | `src/pages/`                             | `routes/` directory                            |
| Filename                     | Free, only `index` adds no segment | Fixed: `page.tsx`, `route.ts`, `layout.tsx` | Free: `about.astro` is `/about`          | Free, encoded in the name: `posts.$postId.tsx` |
| Page vs API                  | Decided by exports                 | Decided by filename (`page` vs `route`)     | Decided by file type (`.astro` vs `.ts`) | Decided by directory and exports               |
| Both from one file           | Yes                                | No                                          | No                                       | No                                             |
| Dynamic segment              | `[id]`                             | `[id]`                                      | `[id]`                                   | `$id`                                          |
| Catch-all                    | `[...slug]`                        | `[...slug]`                                 | `[...slug]`                              | `$`                                            |
| Layout without a URL segment | `(name)` folder                    | `(name)` folder                             | No                                       | `_name` pathless layout                        |
| Typed params                 | No                                 | No                                          | No                                       | Yes, fully                                     |

Astro's flat naming is the closest to Fast's: `src/pages/about.astro` serves `/about` with no ceremony, and nesting is optional. The difference is that Astro decides page-versus-endpoint by file type, so a page and its API cannot share a file.

TanStack Start is the one to beat on type safety. Its routes carry typed params and typed search params, validated per route, so `params.postId` is a known type and a typo is a compile error. Fast's `url.params` is `Record<string, string>` and a typo is `undefined` at runtime. That is a genuine gap.

Next's fixed filenames are the thing export-based routing was built to avoid, though they buy something real: you can tell what a file is without opening it, and a `layout.tsx` next to a `page.tsx` is unambiguous. Fast trades that for free filenames plus a build-time check.

## Examples

A page and its API in one file, which is the case the design exists for:

```tsx
// routes/hashtags.tsx
export const title = "Hashtags";

export default function HashtagsPage() {
  const tags = query(() => fetch("/hashtags").then((r) => r.json()), { key: "hashtags" });
  return <For each={compute(() => tags.data.value ?? [])}>{(t) => <TagRow tag={t} />}</For>;
}

export async function GET() {
  return json(await listHashtags(db));
}
```

A browser navigating to `/hashtags` gets the page. `fetch("/hashtags")` from that same page gets JSON. `PUT /hashtags` gets a 405 with an `Allow` header, because no `PUT` is exported.

Nested dynamic routes:

```
routes/u/[handle].tsx          /u/:handle
routes/u/[handle]/riffs.tsx    /u/:handle/riffs
routes/riff/[id].tsx           /riff/:id
```

An auth section whose pages share a layout and a middleware but no URL prefix:

```tsx
// routes/(auth)/_layout.tsx wraps /login and /signup
import type { LayoutProps } from "@fast/core";

export default function AuthLayout({ children }: LayoutProps) {
  return <main class="auth-card">{children}</main>;
}
```

```ts
// routes/(auth)/_middleware.ts: a signed-in visitor has no business on /login or /signup
import { type Middleware, redirectResponse } from "@fast/core/server";

const middleware: Middleware = (ctx, next) =>
  ctx.session === null ? next() : redirectResponse("/");

export default middleware;
```

```tsx
// routes/(auth)/login.tsx serves /login
export const title = "Sign in";

export default function Login() {
  return <LoginForm />;
}
```

A catch-all for docs:

```tsx
// routes/docs/[...slug].tsx
export default function DocsPage() {
  const path = url.params.slug;   // "getting-started/installation"
  ...
}
```
