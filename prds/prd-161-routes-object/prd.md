# PRD - PRD-161: Every route is a typed value: `routes.about` is `"/about"`

**Type:** feature
**Services:** `@fast/core` (the `routes` export and its types), `@fast/cli` (route scan, `.fast/routes.d.ts`, the runtime map in dev, build and start), `@fast/compiler` if the map is injected, docs
**Depends on:** PRD-74 (export-based routes), PRD-88 (route types: `RouteMap`, `RoutePath`, `ParamsOf`)
**Approved:** 2026-11-22 (user: import from `@fast/core`, params as `routes.blogs.slug({ slug })`, folder index as `routes.blogs.index`; the naming rule and the rest are PM, not asked)

## Overview

Links in a Fast app are plain strings. `RoutePath` (`packages/core/src/router/route-types.ts:28`)
is a union of the app's route patterns generated into `.fast/routes.d.ts`
(`packages/cli/src/route-map.ts`), which can type a link without params, but nothing builds a URL,
nothing checks params, and a renamed page leaves every `href` to it broken until someone clicks it.
A user's `apps/my-app` builds its menu from names (`MenuItem.fromName("Contact Us")` makes
`/contact us`), which no type can check (user, 2026-11-22). The user asked for an inbuilt object:
`routes.about` is `/about`, `routes.index` is `/`, `routes.contactMe` is `/contact-me`.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Where it comes from | `import { routes } from "@fast/core"`, typed through the generated `.fast/routes.d.ts` like `RoutePath`; the runtime map is provided by Fast in dev, build and start (user, 2026-11-22: 1A) | A generated `.fast/routes.ts` imported by path |
| Keys | From the file path, not the URL: each segment in camelCase (`contact-me` and `contact_me`-style separators and dots become camelCase; a leading digit is kept, accessed as `routes["404Help"]`). Route groups `(name)` add no key level. `_`-prefixed files and folders are not routes and not in `routes` (PM, not asked) | Keys from the URL (an `export const path` override would rename the key) |
| How a key maps back | The generated map holds the real URL for every key, so `contactMe` is never guessed back into `contact-me` (PM, not asked) | Convert camelCase back to kebab at runtime (ambiguous) |
| Collisions | Two routes in one folder that produce the same key (`contact-me.tsx` and `contactMe.tsx`) refuse in `fast dev` and `fast build` with both files named. A file beside a folder of the same name is that folder's `index`: `blogs.tsx` beside `blogs/[slug].tsx` is `routes.blogs.index`, `users/[id].tsx` beside `users/[id]/posts/[post].tsx` is `routes.users.id.index({ id })`; two pages for one URL stay the existing duplicate-URL error (PM, not asked, 2026-11-22, task 1 review: refusing these common layouts broke 4 tests and would break apps) | Suffix the second key; refuse a key equal to a sibling folder (task 1's first version) |
| Folder index | `routes/blogs/index.tsx` is `routes.blogs.index`, the same rule as `routes.index` for `/` (user, 2026-11-22: 3A) | `routes.blogs` as both the URL and the folder |
| Params | A param segment's key is its name without brackets, and the route is a function taking its params: `routes/blogs/[slug].tsx` is `routes.blogs.slug({ slug })`, a catch-all `[...path]` takes an array, an optional segment an optional key. Values are encoded with `encodeURIComponent` per segment (user, 2026-11-22: 2A; encoding PM) | `routes.blogs.$slug(...)` |
| `export const path` | The key comes from the file, the value from `path`: `routes/legacy.tsx` with `path = "/u/[id]"` is `routes.legacy({ id })` (PM, not asked) | Key from the override |
| Types | A static route's value is typed as its literal (`"/about"`), assignable to `RoutePath` and `string`. A param route returns a string typed by its pattern (template literal where TypeScript allows) (PM, not asked) | Plain `string` |
| Query and hash | Out of the key: `routes.blogs.slug({ slug })` takes an optional second argument `{ query?, hash? }` that appends them (PM, not asked) | No query support |
| Off switch | Nothing is forced: `routes` is an import; an app that never imports it pays nothing in the browser bundle (tree-shaken or not shipped). `fast.config.ts` `routes.typedObject: false` skips generating the map (PM, not asked) | None |

## The shape

```ts
import { routes } from "@fast/core";

routes.index;                         // "/"
routes.about;                         // "/about"
routes.contactMe;                     // "/contact-me"     (routes/contact-me.tsx)
routes.blogs.index;                   // "/blogs"          (routes/blogs/index.tsx)
routes.blogs.slug({ slug: "hi" });    // "/blogs/hi"       (routes/blogs/[slug].tsx)
routes.docs.path({ path: ["a", "b"] }); // "/docs/a/b"     (routes/docs/[...path].tsx)
routes.pricing;                       // "/pricing"        (routes/(marketing)/pricing.tsx)
routes.blogs.slug({ slug: "hi" }, { query: { ref: "nav" }, hash: "comments" });
                                      // "/blogs/hi?ref=nav#comments"

<a href={routes.about}>About</a>
navigate(routes.blogs.index);
// @ts-expect-error: no routes/abuot.tsx
routes.abuot;
```

## Functional requirements

**FR1 The map.** The route scan that writes `.fast/routes.d.ts` also derives, for every page and
handler route, its key path and URL by the rules above. Collisions refuse with both files named.

**FR2 Types.** `.fast/routes.d.ts` declares the shape of `routes` (nested objects, literal string
values, param functions typed by `ParamsOf`), so `routes.x` autocompletes, a missing route is a type
error, and a missing or wrongly typed param is a type error. Before the first `fast dev`, `fast build`
or `fast types`, `routes` is typed loosely and documented as such.

**FR3 Runtime.** `routes` works on the server (render, loaders, handlers, middleware, `rpc()`) and in
the browser after hydration and client navigation, in `fast dev`, `fast build` and `fast start`.
`fast dev` refreshes it when a route file is added, renamed or removed. Param values are encoded per
segment; query and hash are appended.

**FR4 Cost.** An app that never imports `routes` ships no map to the browser. An app that does ships
only what it uses where the bundler allows, and at most the map's size otherwise; the build reports
the size.

## Non-functional requirements

- No new runtime dependency.
- The map is generated from the same scan as `RouteMap`, so the two can never disagree.

## Testing

- CLI: key derivation for index, nested, kebab, snake, dotted, leading digit, groups, `_` files,
  `export const path`, params, catch-all, optional; collisions refused with both files named;
  `.fast/routes.d.ts` output.
- Types (`tsc`): literal values, `RoutePath` assignability, a missing route and a missing param are
  errors, catch-all takes an array.
- Core: runtime values on the server and in the browser, encoding, query and hash.
- E2E (fixture app): links built with `routes` navigate correctly on the client and server-render the
  same `href`; adding a route in `fast dev` makes it available without a restart.
- `verify:scaffold`: templates type-check with `routes` used in their navs.

## Migration

- `docs/routing/`: a "Linking with `routes`" page or section, and `RoutePath`'s page pointing to it.
- create-fast templates and starters: navs use `routes.*` instead of string literals.
- `PRODUCT.md` routing section; the Fast Field Guide's routing entries.

## Out of scope

- Checking every `<a href>` string literal in JSX against routes (a lint, possibly later).
- Typed `navigate()` overloads beyond accepting the `routes` values (they are already strings).
- Typed search params for other routes (`searchParam.href` covers the current page).

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-11-22 | Task 1: refusing a file beside a same-named folder breaks common layouts (`blogs.tsx` + `blogs/[slug].tsx`) | The file becomes the folder's `index` (PM, not asked) | Decisions |
