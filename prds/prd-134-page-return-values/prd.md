# PRD - PRD-134: A page or layout may return a string, number or nothing

**Type:** bug fix
**Services:** `@fast/core`
**Depends on:** PRD-110 (nested layouts)
**Approved:** 2026-10-19 (user: "go with both")

## Overview

Any JSX child may be a string, number, `null` or `undefined`, but a route component must return a DOM
`Node`: a page returning `"Hello"` or `null` breaks the client Outlet. A session working on `apps/sample`
started a fix in the user's checkout (saved on branch `wip/page-return-values`: a `toNode()` in
`layout-outlet.ts` and tests); this PRD finishes it.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Accepted returns | `Node`, string, number, bigint, `null`, `undefined`, `false`, `true` (as nothing), arrays of these | Strings only |
| Where | Every place a page or layout result is used: client Outlet, hot-reload path, SSR (`_renderOutletSSR`, render-modes), hydration, nav partials, static build | Client only |
| Type | Route component return type widens to `Node \| string \| number \| null \| undefined \| boolean` (and arrays) | |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** A page returning `"Hello"`, `42`, `null` or `[<p/>, "x"]` renders identically in SSR, hydration and client navigation, in dev, start and build.
**FR2** A layout returning such values around `children` works the same way.

## Testing

- Start from `wip/page-return-values` (cherry-pick, keep its tests). Add SSR, hydration and e2e cases.
