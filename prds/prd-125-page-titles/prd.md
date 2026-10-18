# PRD - PRD-125: A page's title is in the HTML it is served, and layouts can wrap it

**Type:** feature
**Services:** `@fast/core`, `@fast/cli`, docs, create-fast
**Approved:** 2026-10-18 (all decisions as proposed)

## Overview

A route can `export const title`, but it only works in one place. Today:

- The document shell hardcodes `<title>Fast App</title>`
  (`packages/cli/src/index.ts`, `documentShell()`; `packages/cli/src/build.ts`,
  `wrapDocument()`). A direct load or refresh of `/about` always says "Fast App",
  so crawlers, link previews and the first paint never see the page's title.
- The full SSR path never reads the `title` export. Only the server-navigation
  partial does (`metaModule.title`), and the client then sets `document.title`
  (`packages/core/src/dom/layout-outlet.ts`).
- Navigation that is not server navigation leaves the title unchanged.
- A layout cannot contribute: nothing reads a `title` from `_layout`, and nothing
  nests or templates titles ("About | Riffline" is typed out on every page).
- There is no way to change the fallback "Fast App" short of editing the CLI.
- `title(params)` cannot depend on loader data, so a post or profile page cannot
  title itself with the post or user name.

`docs/routing/export-based-routing.mdx` documents `title` as "sent with a server
navigation partial", which is the gap stated as a feature.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Layout nesting | A layout exports `titleTemplate = "%s | Site"`; the page title fills `%s`. Nested layouts chain inner to outer. A layout may also export `title`, the default for pages under it that export none | Config template only; a layout `title` function for full control |
| App-level config | `fast.config.ts` takes `title` (the fallback) and `titleTemplate` (outermost wrapper). Both optional | `title` only |
| Client navigation | Titles resolve on the client too, on every route change, in every navigation mode | Server navigation only (today's behavior) |
| Dynamic titles | `title(params, { data })`, `data` being the loader result | `title(params)` only, loader-driven titles as a follow-up |
| Signature compatibility | `data` is a second argument, so every existing `title(params)` keeps working unchanged | A single context object, breaking the current signature |
| Fallback and templates | the config `title` fallback is not run through any template, so an app does not get "Site | Site" | Template it like any other title |
| Layout default and its own template | A layout's `titleTemplate` wraps its own `title` default too, like any title from below it (user, 2026-10-18: option A) | Leave the layout's own default unwrapped |
| Precedence | Page `title`, then nearest layout `title`, then config `title`, then "Fast App" | None |
| A page exporting `titleTemplate` | A one-time dev warning naming the file: `titleTemplate` only applies in a `_layout`. `fast build` shares the check, and `routes.warnUnknownExports: false` turns it off (PM, 2026-10-18) | Silently ignore it; apply a page's own template |
| Nav partial with no title anywhere | Sends the same default a full load shows ("Fast App", or the config `title`), so client navigation never keeps a stale tab title (PM, 2026-10-18) | Send no title and leave the tab as it was |
| Malformed layout `titleTemplate` | Caught at startup with an error naming the file: a literal by the route scan (`fast dev`, `fast build`), a computed value by `fast start` when it loads the built layouts. The per-request check stays as the fallback (a computed value in dev), and its 500 names the file (PM, 2026-10-18) | A 500 on every request under the layout |
| Off switch | Opt-in throughout: with no config, no layout export and no page `title`, the output is byte-for-byte today's "Fast App". `titleTemplate: false` in config disables templating app-wide, layouts included | None |

## The shape

```ts
// fast.config.ts
export default {
  title: "Riffline",                // fallback when nothing else sets one
  titleTemplate: "%s | Riffline",   // optional, wraps every resolved title
};
```

```tsx
// pages/_layout.tsx
export const titleTemplate = "%s - Account";   // wraps titles of pages beneath it
export const title = "Overview";               // default for pages that export none

// pages/account/orders/[id].tsx
export async function loader({ params }: LoaderArgs<"/account/orders/[id]">) { ... }
export const title = (params: { id: string }, { data }: TitleContext<typeof loader>) =>
  `Order ${data.order.number}`;
```

Resolved: `Order 42` -> layout `Order 42 - Account` -> config `Order 42 - Account | Riffline`.
A page under that layout with no `title` of its own: `Overview - Account | Riffline`.

## Functional requirements

**FR1 Config.** `fast.config.ts` accepts `title` (string) and `titleTemplate`
(string containing exactly one `%s`, or `false`). A bad value fails at config load
with a message naming the field. `documentShell()` and the build's `wrapDocument()`
both take the resolved title, so dev, `fast start` and static output agree.

**FR2 Resolution.** One pure function in `@fast/core` takes the page module, its
layout modules (outermost first), params, loader data and the config, and returns
the final title or `undefined`. Dev, build, the nav partial and the client all call
it, so the four paths cannot drift.

**FR3 SSR.** The full-page render resolves the title after the loader runs and
writes it into `<title>`, HTML-escaped. A page whose `title` function throws logs
the error and falls back to the next level rather than failing the request.

**FR4 Nav partial.** The server-navigation partial sends the resolved title, layout
templates included, not the raw page export.

**FR5 Client navigation.** On every route change in any navigation mode the client
sets `document.title` from the same resolver, using the layout and page modules it
already loaded. Hydration does not rewrite a title the server already wrote.

**FR6 Escaping and types.** Title text is escaped in the shell. `title`,
`titleTemplate` and `TitleContext<typeof loader>` are typed in `route-type.ts`, and
`%s` in a `titleTemplate` literal is checked at the type level where a literal type
allows it.

**FR7 Docs and templates.** `export-based-routing.mdx`, `layouts-outlets.mdx`, the
getting-started curl example and PRODUCT.md describe the new behavior; the starters
set a fallback `title` and a layout `titleTemplate`.

## Non-functional requirements

- No cost when unused: the resolver returns immediately when no config title, template or `title` export exists.
- A cached or static page's title is resolved at render or build time, so the cache holds the right `<title>`.

## Testing

- Unit (`packages/core/tests/`): the resolver across precedence, nested templates, `false`, a throwing `title`, `%s` validation.
- CLI (`packages/cli/tests/`): config validation; dev shell, build output and `fast start` all carry the resolved title.
- e2e (`tests/e2e/`): a direct load, a refresh and a client navigation each show the same title, in server-navigation and client modes.
- `verify:scaffold` for the starter changes.

## Migration

- `docs/routing/export-based-routing.mdx` (the `title` row and its comment), `docs/routing/layouts-outlets.mdx`, `docs/getting-started/index.mdx`, PRODUCT.md routing section.
- `apps/starters/blog`, `apps/website` and riffline: drop hand-typed suffixes in favor of a layout `titleTemplate`.
- `create-fast` templates: add the fallback title and template; run `sync-create-fast` afterwards.

## Out of scope

- Other head tags (`meta`, `link`, Open Graph) and a `<Head>` component or `useHead`: a separate PRD, which this resolver is built to extend.
- Reactive titles driven by client `state()` after load.
- Per-locale titles.

## Review log

| Comment | Decision | Where |
|---|---|---|
| Does a layout's `titleTemplate` wrap its own `title` default? (2026-10-18, raised by the task 1 implementer) | Yes, option A: one rule, every title passes through every template above it; only the config fallback is exempt | Decisions, The shape |
| Task 1 reviewer: the shape's example gave "Account - Account" for a bare page | Example changed to a layout `title = "Overview"` | The shape |
| Task 3 reviewer: no test that `</title><script>` in loader data stays inert, and none for a malformed layout `titleTemplate` on the full-render path (2026-10-18) | Tests added for the shell, the nav partial and the built file, and for the malformed template under dev, build and start; the 500 now names the layout file | Decisions (malformed layout `titleTemplate`) |
