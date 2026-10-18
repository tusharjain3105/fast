# PRD - PRD-133: `data-*` attributes are always the app's; active links get `aria-current`

**Type:** bug fix, feature
**Services:** `@fast/core`, `@fast/compiler`, docs, apps/website
**Depends on:** PRD-120 (class typing)
**Approved:** 2026-10-19 (user: option a, "go with both")

## Overview

Fast reserves `data-active` on `<a>` for a class name applied when the link matches the current path
(`layout-outlet.ts`). So in the user's `apps/sample`:
`<a class="text-sm data-[active=true]:underline" data-active={String(active)}>`

- does not type-check with a boolean (`data-active` is typed `string` on anchors);
- renders no `data-active` attribute on the server (SSR strips it);
- in the browser replaces the whole `className` with `"true"` or `""`, wiping `text-sm`.

The Tailwind and shadcn `data-[state=x]:` pattern cannot work on links.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| `data-*` | Fast claims no `data-` name. Every `data-*` renders as written in SSR, hydration and client; typed `MaybeReactive<string \| number \| boolean>` on every element; `true`/`false`/numbers render as `"true"`/`"false"`/`"3"`; `null`/`undefined` omit it | Keep `data-active` reserved |
| Active links | Fast sets `aria-current="page"` on an internal `<a>` whose `href` path matches `url.pathname` (query and hash ignored), on the server and on every navigation; removed when it stops matching | Data attribute; class only |
| Old feature | Renamed `activeClass="underline"`: adds and removes that class without touching others (works with `class`, `className` and reactive classes, PRD-120); typed on anchors | Keep `data-active` with a deprecation period |
| Migration | `apps/website` and docs move to `activeClass`/`aria-current`. A `data-active` whose value is not `"true"`/`"false"` on an internal link gets a one-time dev hint pointing to `activeClass` (it now renders as a plain attribute) | Silent |
| Off switch | `aria-current` you set yourself always wins (including `aria-current={false}` to suppress); `routes: { ariaCurrent: false }` in `fast.config.ts` turns automatic marking off (typed through PRD-126 FastConfig) | |

## Functional requirements

**FR1** `data-active={bool}` type-checks on `<a>` and every element, renders in SSR, hydration and client, and updates reactively; other classes are untouched.
**FR2** The link to the current page has `aria-current="page"` in server HTML and after client navigation; other links do not.
**FR3** `activeClass` adds/removes its class only.
**FR4** The off switches work as stated.

## Testing

- Core unit and type tests; e2e with the user's exact pattern (`class="text-sm data-[active=true]:underline" data-active={...}`) and an `aria-[current=page]:` link across navigation.
