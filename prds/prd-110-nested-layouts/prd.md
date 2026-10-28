# PRD - PRD-110: Nested layouts render

**Type:** bug fix
**Services:** `@fast/cli`, `@fast/core`
**Depends on:** nothing (builds on PRD-10 layouts and outlets, PRD-103 static pre-render with layouts)
**Approved:** 2026-10-15 (PM, on the user's delegation; confirmed by the user by hand)

## Overview

`docs/routing/layouts-outlets.mdx` says layouts nest by directory: `routes/admin/_layout.tsx` renders
inside `routes/_layout.tsx`. The code wires only the root one. The dev server, `fast start`, the
`fast build` static pre-render and the client boot all resolve `routesDir/_layout.tsx` and pass at most
one layout (`packages/cli/src/index.ts` ~1286, ~1589, ~2431-2495, ~3445, ~3793, ~4158). A
`_layout.tsx` in any subdirectory is ignored. `packages/cli/src/build.ts:81` already computes the chain
of layout identities for a route, and `_renderOutletSSR` takes a `layouts` array, so the pieces exist.
Found during PRD-103 review; the user confirmed it by hand on 2026-10-15.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Which layouts wrap a page | Every `_layout.tsx` from `routes/` down to the page's directory, outermost first | Nearest one only |
| Where | One resolver used by the dev server, `fast start`, the static pre-render, nav partials and the client router | Fix each call site on its own |
| Client navigation | A layout shared by the old and new page keeps its DOM and state; only layouts below the first difference re-render | Re-render every layout |
| A layout file with no default export | Startup error naming the file, like other route export errors | Skip it silently |
| Off switch | None: a bug fix (a directory without `_layout.tsx` behaves as today) | |

## Functional requirements

**FR1** A page under `routes/a/b/` renders inside `routes/_layout.tsx`, `routes/a/_layout.tsx` and
`routes/a/b/_layout.tsx` (whichever exist), outermost first, in `fast dev`, `fast start` and the
`fast build` static pre-render, with SSR, static, ISR and PPR pages alike.
**FR2** The page hydrates without replacing server HTML: Outlet anchors line up through every layout.
**FR3** Client navigation between two pages under `routes/a/` keeps `routes/a/_layout.tsx` state (a
counter in it survives); navigating out of `routes/a/` removes that layout.
**FR4** Nav partials (`/__fast/nav/<path>`) keep returning the page alone: shared layouts stay mounted
and a newly entered layout renders on the client (PM, 2026-10-15: sending layouts in partials needs
hydration to scope its anchors to the partial, a bigger change for little gain).

## Testing

- Fixture: `tests/e2e/fixture-app/routes/nested/_layout.tsx` and `routes/nested/deep/_layout.tsx`, each
  with a counter, and pages at each level plus a sibling outside `nested/`.
- e2e in the root and production configs: markup order, clicks in every layout after load, state kept
  across navigation inside `nested/`, layout gone after leaving it.
- Unit test for the resolver (chain order, missing levels, dynamic segment directories).
