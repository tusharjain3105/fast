# PRD - PRD-115: Route groups: a `(name)` folder adds no URL segment

**Type:** feature (opt-in by folder name)
**Services:** `@fast/core` (router scanner, layout chain), `@fast/cli`, docs
**Depends on:** PRD-110 (nested layouts)
**Approved:** 2026-10-17 (requested by the user while building an auth UI in `apps/sample`)

## Overview

Folders map to URL segments, so pages that should share a layout but not a URL prefix need
`export const path` in every file (`apps/sample/routes/auth/login.tsx` uses `export const path = "/login"`
to get `/login` instead of `/auth/login`). Next.js, SvelteKit and Remix solve this with route groups:
a folder named `(auth)` organises files and applies its `_layout.tsx` and `_middleware.ts` without
adding a segment. `routes/(auth)/login.tsx` serves `/login` inside `routes/(auth)/_layout.tsx`.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Syntax | A folder whose whole name is `(name)`, as in Next.js and SvelteKit | `_group` prefix (`_` already means "not a route") |
| URL | The group folder is dropped from the path: `routes/(auth)/login.tsx` is `/login`, `routes/(shop)/(cart)/index.tsx` is `/` | |
| Layouts and middleware | A group's `_layout.tsx` and `_middleware.ts` apply to every file under it, in the PRD-110 chain order | |
| Two files resolve to the same URL (`(a)/x.tsx` and `(b)/x.tsx`, or a group page and a plain page) | Startup error naming both files, like any other route clash | Last one wins |
| `export const path` inside a group | Still wins over the file path; the group's layouts still apply | |
| Client navigation between groups | Layouts diff by file identity (PRD-110), so moving between `(auth)` and `(app)` swaps their layouts and keeps the root one | |
| Off switch | Opt-in by naming a folder `(name)`; existing apps are unchanged. A literal `(name)` URL segment needs `export const path` | |

## Functional requirements

**FR1** `routes/(auth)/login.tsx` serves `/login` in dev, start and build (static pre-render included),
wrapped by `routes/_layout.tsx` then `routes/(auth)/_layout.tsx`.
**FR2** Nested groups and groups under normal folders work: `routes/shop/(auth)/login.tsx` is `/shop/login`.
**FR3** A URL clash between groups, or with a plain route, fails at startup naming both files.
**FR4** Typed routes (`Route`, `.fast/routes.check.ts`), the route map, nav partials and Studio show the
URL without the group.
**FR5** `docs/routing/` documents groups with the auth example.

## Testing

- Scanner unit tests: path mapping, nesting, clash errors, `export const path` inside a group.
- Layout-chain unit test: group layouts in the chain.
- e2e (root and production): `(auth)` with `/login` and `/signup` sharing a layout, `(app)` with `/`;
  navigating `/login` to `/` swaps the group layout and keeps a root-layout counter.
