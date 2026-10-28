# PRD-134 solution note

## What shipped

- `packages/core/src/dom/page-result.ts`: `pageResultNode()` (client) and `pageResultHtml()` (server) turn what a page or layout returns into a Node or markup. Accepted: Node, string (escaped on the server), number, bigint, `null`, `undefined`, `true`/`false` (nothing), and arrays of these nested to any depth.
- Used at every site a route component's result is read: the client Outlet (`mount`, including the dev hot path through `buildInstance`), hot swap (`hmr/swap.ts`), `_renderOutletSSR` (so `fast dev`, `fast start`, every render mode and the static build), and the server navigation partial in `packages/cli/src/index.ts` (`_pageResultSSR`). Hydration needed no change: it adopts the server's nodes between the outlet anchors.
- Types: `RouteComponent<P> = (props: P) => PageResult` for `RouteConfig.page`, `layout`, `layouts` and the build's prerender components; `RouteComponent` and `PageResult` are exported from `@fast/core`.
- Started from `wip/page-return-values` (cherry-picked onto `main`, its two tests kept with colon names).
- Docs: `docs/routing/introduction.mdx` says what a page or layout may return.

## Decided

- An empty result renders an empty text node on the client, not an empty fragment, so hot replacement has a node to swap in front of (implementer, 2026-10-19).
- A page returning an array or fragment now gets `onMount` for each top-level element; before, only a single-element page did (implementer, 2026-10-19).
- `true` renders nothing on a page, as in React. Inside JSX children the runtime still renders `true` as `"true"` on the server and nothing on the client; that pre-existing mismatch is out of scope (implementer, 2026-10-19).
- A page returning a raw string is now escaped on the server; before, `_renderOutletSSR` wrote it unescaped and the nav partial wrote `"null"` for `null` (implementer, 2026-10-19).

## What running it found

- Unit: `packages/core/tests/dom/page-result.test.ts` (13: normalizers, SSR, a layout returning an array, client navigation, mount lifecycle, dev hot path and swap, hydration with interactivity), the cherry-picked layout-outlet tests, and a static build test in `packages/cli/tests/build.test.ts`.
- e2e: `tests/e2e/page-returns.spec.ts` with `tests/e2e/fixture-app/routes/returns/` (a layout returning an array; pages returning a string, 42, `null`, an array, a server-navigation page and a static page), run by the dev and start configs: server markup, direct-load hydration and client plus server navigation keep the layout's state.
- `main` was missing the PRD-131 icons fixture routes (a global `Icon?` gitignore pattern), so the SSR golden test failed on `main`; the fix commit from the PRD-131 branch was re-applied here.
- Suites on the final tree: `bun run test` 3668 pass, 15 skip, 0 fail; `bun run test:e2e` dev 199, blog 22, production 70, start 32, all passed; `bun run check` clean.
