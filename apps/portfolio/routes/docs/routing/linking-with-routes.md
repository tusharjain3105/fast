---
title: "Linking with routes"
---

# Linking with `routes`

`routes`: every route of the app as a typed value. `routes.about` is `"/about"`, and a renamed page is a type error at every link to it.

## API

```ts
import { routes } from "@fast/core";

routes.index; // "/"                (routes/index.tsx)
routes.about; // "/about"           (routes/about.tsx)
routes.contactMe; // "/contact-me"      (routes/contact-me.tsx)
routes.blogs.index; // "/blogs"           (routes/blogs/index.tsx)
routes.blogs.slug({ slug: "hi" }); // "/blogs/hi"        (routes/blogs/[slug].tsx)
routes.docs.path({ path: ["a", "b"] }); // "/docs/a/b"        (routes/docs/[...path].tsx)
routes.pricing; // "/pricing"         (routes/(marketing)/pricing.tsx)
routes["404Help"]; // "/404-help"        (routes/404-help.tsx)
routes.blogs.slug({ slug: "hi" }, { query: { ref: "nav" }, hash: "comments" });
// "/blogs/hi?ref=nav#comments"

interface RouteLinkOptions {
  query?: Record<
    string,
    string | number | boolean | (string | number | boolean)[] | null | undefined
  >;
  hash?: string;
}
```

| Rule                                                                                                                                                      | Example                                             | Key                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| Each file or folder name is one key level, in camelCase: any run of characters that are not letters or digits splits words, the case of each word is kept | `contact-me.tsx`, `contact_me.tsx`, `robots.txt.ts` | `contactMe`, `contactMe`, `robotsTxt`                                     |
| `index` is the folder's own URL                                                                                                                           | `index.tsx`, `blogs/index.tsx`                      | `routes.index`, `routes.blogs.index`                                      |
| A leading digit is kept: read it with brackets                                                                                                            | `404-help.tsx`                                      | `routes["404Help"]`                                                       |
| A route group `(name)` adds no level                                                                                                                      | `(marketing)/pricing.tsx`                           | `routes.pricing`                                                          |
| `_`-prefixed files and folders are not routes, and not in `routes`                                                                                        | `_layout.tsx`, `_lib/x.ts`                          | none                                                                      |
| A file beside a folder of the same name is that folder's `index`                                                                                          | `blogs.tsx` beside `blogs/[slug].tsx`               | `routes.blogs.index`                                                      |
| A param segment's key is its name, and the route is a function of its params                                                                              | `blogs/[slug].tsx`, `users/[id]/posts/[post].ts`    | `routes.blogs.slug({ slug })`, `routes.users.id.posts.post({ id, post })` |
| A catch-all takes an array of one string or more                                                                                                          | `docs/[...path].tsx`                                | `routes.docs.path({ path: ["a", "b"] })`                                  |
| `export const path` sets the value, the file still sets the key                                                                                           | `legacy.tsx` with `path = "/u/[id]"`                | `routes.legacy({ id })`                                                   |
| A page and a handler file for one URL share one key                                                                                                       | `about.tsx` and `about.ts`                          | `routes.about`                                                            |

- A static route's value is its routed path as written, typed as that literal (`"/about"`), so it is assignable to `RoutePath` and to `string`.
- A param route encodes each value with `encodeURIComponent` (`{ slug: "a b" }` builds `/blogs/a%20b`, `{ slug: "x/y" }` builds `/blogs/x%2Fy`; a catch-all joins its encoded parts with `/`). A missing or empty param throws, naming the route and the param.
- `query` and `hash` are the second argument of a param route; a static route is a plain string, so add them to it as to any string. `query` goes through `URLSearchParams`: an array value repeats the key, `null` and `undefined` are left out, an empty query adds no `?`. `hash` is added with or without its leading `#`.
- `routes` is read-only and holds own keys only: a route named `constructor` or `toString` is a URL like any other, and no inherited member reads as a route.

Collisions refuse in `fast dev`, `fast build` and `fast types`, naming both files:

```
routes/contact-me.tsx and routes/contactMe.tsx both name routes.contactMe in the routes object. Rename one of them.
```

A name with no letter or digit (`routes/---.tsx`) has no key and refuses too. Two pages for one URL are still the duplicate-URL error they always were.

| `fast.config.ts`     | Type      | Default | What it does                                                                                          |
| -------------------- | --------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `routes.typedObject` | `boolean` | `true`  | `false` writes no `routes` type, ships no map, and makes any read of `routes` throw naming the switch |

## Why

Links were plain strings. `RoutePath` could type a link without params, but nothing built a URL, nothing checked params, and a renamed page left every `href` to it broken until someone clicked it. A menu built from names (`"Contact Us"` turned into `/contact us`) is a bug no type can catch.

`routes` is generated from the same scan as the route table and `RouteMap`, so a key exists exactly when the route does, and the two can never disagree. Keys come from the file path, not the URL: an `export const path` override changes where a link goes, not what the code calls it. The map holds the real URL for every key, so `contactMe` is never guessed back into `contact-me`.

It costs nothing to an app that does not use it. `routes` is an import: a client build of an app that never imports it drops the object and the map, and `fast build` says so.

## How to use

```tsx
import { navigate, routes } from "@fast/core";

export default function Nav() {
  return (
    <nav>
      <a href={routes.index}>Home</a>
      <a href={routes.blogs.index}>Blog</a>
      <a href={routes.blogs.slug({ slug: "hello-world" })}>First post</a>
      <button onClick={() => navigate(routes.about)}>About</button>
    </nav>
  );
}
```

`routes` works on the server (render, loaders, handlers, middleware, `rpc()`) and in the browser, in `fast dev`, `fast build` and `fast start`. Values are strings, so `navigate()`, `redirect()`, `activeClass` and automatic `aria-current` take them as they take any href. Keep external links and same-page anchors (`#top`) as strings.

Types:

- `fast dev`, `fast build` and `fast types` write the shape of `routes` into `.fast/routes.d.ts`: a missing route, a missing param or a param of the wrong type is a `tsc` error, and the editor completes keys.
- Before the first of them runs (a fresh clone), every key is typed loosely, as a URL string, a folder and a param route at once: code compiles, nothing is checked. A scaffolded app runs `fast types` after install, and CI should run it before `tsc`.
- `fast dev` rewrites the type and the map when a route file is added, renamed or removed. The server renders with the new map at once, and open pages are sent it over the HMR socket, so no restart is needed.

`fast build` prints the map's size and whether the browser gets it:

```
Routes map: 401 B, not shipped (no client code imports routes)
Routes map: 4.5 kB, shipped to the browser (client code imports routes)
```

"Shipped" is read from the bundler's own record of which modules ended up in the client output, not from the output's text.

Known limits:

- Outside `fast dev`, `fast build` and `fast start` (a plain `bun test` importing a component) no map is loaded, and reading `routes` throws saying so. Write the URL string there, or call `_installRoutes()` from `@fast/core` with a map in the test's setup.
- In a built server, `env.ts` loads before the map is installed, so it cannot read `routes` at its top level. Read it inside a function.
- Adding `blogs/[slug].tsx` beside `blogs.tsx` turns `routes.blogs` from a string into a folder (`routes.blogs.index`). Typed code is told by `tsc`; untyped JavaScript would stringify the folder object.
- There is no optional-segment syntax: `[[slug]].tsx` is an ordinary route whose key is `slug`.
- A static value is the raw routed path, not percent-encoded: a file named `café.tsx` is `"/café"`, which the browser encodes when it requests it.

## Compared with

|                  | Fast                                             | Next.js                                                  | Astro                      | TanStack Start                               |
| ---------------- | ------------------------------------------------ | -------------------------------------------------------- | -------------------------- | -------------------------------------------- |
| Link to a page   | `href={routes.about}`                            | `href="/about"`, checked with `typedRoutes`              | `href="/about"`, unchecked | `<Link to="/about">`, checked                |
| Link with params | `routes.blogs.slug({ slug })`, built and encoded | Template string, checked as a pattern with `typedRoutes` | Template string            | `<Link to="/blogs/$slug" params={{ slug }}>` |
| Renaming a page  | Every link is a `tsc` error                      | Every typed link is a `tsc` error                        | Found by clicking          | Every link is a `tsc` error                  |
| Key or URL       | A key from the file path; the URL is a value     | The URL                                                  | The URL                    | The URL pattern                              |
| Off switch       | `routes.typedObject: false`, or never import it  | Off by default                                           | n/a                        | n/a                                          |

## Examples

A nav from a list, each entry typed:

```tsx
import { routes } from "@fast/core";

const links = [
  { href: routes.index, label: "Home" },
  { href: routes.blogs.index, label: "Blog" },
  { href: routes.contactMe, label: "Contact" },
] as const;

export function Menu() {
  return (
    <ul>
      {links.map((link) => (
        <li>
          <a href={link.href}>{link.label}</a>
        </li>
      ))}
    </ul>
  );
}
```

A redirect to a static route with a query. A static route is a plain string, so the query is added as to any string:

```ts
import { type GuardFn, redirect, routes } from "@fast/core";

const requireUser: GuardFn = async (ctx) => {
  const user = await currentUser(ctx.request!);
  if (user === null)
    return redirect(`${routes.login}?${new URLSearchParams({ next: ctx.pathname })}`);
  return undefined;
};
```

A link to a section of another page:

```tsx
<a href={routes.blogs.slug({ slug }, { hash: "comments" })}>Comments</a>
```
