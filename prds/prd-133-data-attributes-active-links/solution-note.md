# PRD-133 solution note

## What shipped

- `data-*` is never reserved. The `data-active` special cases are gone from `h.ts` (server and client), the SSR compiler (`ssr-templates.ts`) and `layout-outlet.ts`. Booleans and numbers render as their text; `null` and `undefined` leave the attribute out on every path. Typed `MaybeReactive<string | number | boolean | null | undefined>` on HTML and SVG elements.
- Active links (`packages/core/src/dom/active-link.ts`), after the review rework below:
  - Server: links stay plain static markup on the compiler's template path. `_renderOutletSSR` marks `aria-current="page"` on the `<a>` tags whose href path is the request's page. A static template marks its own markup once per path and caches it (64 paths per template). The whole page gets one `indexOf` pass only when some other path (a dynamic template, a compiled renderer, `h()`) wrote an `<a>`. A server navigation partial is marked the same way.
  - Browser: one `url.pathname` subscription marks every `a[href]` in the document in one pass. It runs after hydration, after every navigation and after a server partial is inserted. A link a client render builds later is marked when `h()` creates it, and a reactive `href` or class list re-marks its own link.
  - Matching: same origin, path only (query and hash ignored), `/x/` and `/x` match each other. A hash-only href is never marked; a `target="_blank"` link is.
  - `activeClass` toggles only its own class tokens. A link with `activeClass` takes the runtime path: on the server its class is joined as a plain value, and it carries a hydration marker so the browser learns which class is its own.
- Off switches: an `aria-current` on the link wins (`false` included); `routes: { ariaCurrent: false }` in `fast.config.ts` (in `CONFIG_KEYS`, `FastConfig`, the validator and the docs table) calls `setAriaCurrent(false)` on the server and in the generated client entry.
- Dev hint: a `data-active` that is not `"true"`/`"false"` prints one warning pointing at `activeClass`.
- Docs: `docs/routing/navigation.mdx` (active links table, matching rules, Tailwind patterns, migration); `docs/tooling/cli-and-compiler.mdx`; `PRODUCT.md`. `apps/website` moved to `activeClass`.

## Review rework (2026-10-19)

The first version made `aria-current` a reactive prop on every internal link. The reviewer's bench (100 static internal links, rendered at `/p/3`) found the cost. Before is e71bc80, after is this branch; render times are per render, 5000 renders:

| | e71bc80 | first version | after rework |
|---|---|---|---|
| compiled module | 12,752 B | 52,481 B | 12,752 B |
| HTML | 5,288 B | 7,198 B | 5,308 B (the one `aria-current="page"`) |
| SSR render | 0.0018 ms | 0.108 ms | 0.0018 to 0.0020 ms |
| hydration markers | 0 | 100 | 0 |
| browser computes | 0 | 100 | 1 shared subscription |

- The server reads the page path through a source `server-url.ts` registers (`_setServerPathSource`), once per page render; reading it through the `url` store was most of the remaining cost.
- Running the e2e after the rework found a pre-existing hydration bug the first version had hidden. A compiled read of `url` (`data-active={url.pathname === "/x"}`) was a computed in the browser but a plain value on the server, because the server's scoped `url` read did not count as reactive. So the server wrote no marker, and every hydration id after it shifted (the layout's button stopped working). The scoped read now calls `noteReactiveRead()`, as `searchParam()` already does.

## Decided

- `null`/`undefined` are omitted for `aria-*` too, not only `data-*`; they used to render as `"null"`/`"undefined"` (implementer, 2026-10-19).
- An `aria-current="page"` the app writes itself reads the same as Fast's after hydration, so Fast moves it on navigation; any other authored value, or one set on a link built in the browser, is left alone. Documented (implementer, 2026-10-19).
- Server marking applies to hrefs starting with `/`; relative hrefs are marked by the browser after hydration (implementer, 2026-10-19).
- Markup that reaches the page as raw HTML outside Fast's render paths is not marked on the server, only in the browser (implementer, 2026-10-19).
- `_resetActiveLinkUpdater()` is a test seam for tests that replace the url store (implementer, 2026-10-19).
- TypeScript does not check hyphenated JSX attributes against an index signature, so `data-x={{}}` still type-checks; booleans, numbers and reactives are accepted (implementer, 2026-10-19).

## What running it found

- Unit: `packages/core/tests/dom/active-link.test.ts` (16: data-* on all paths, the user's pattern, no markers on plain links, trailing slashes, relative, `target="_blank"`, hash-only and external links, links added later, activeClass beside a reactive className, user aria-current, the config switch, the dev hint, hydration then navigation, hydration alignment of a url-derived attribute), `active-link-types.test.tsx` (tsc), a compiler test proving both compile targets render the same marks, and `packages/cli/tests/active-link-config.test.ts`.
- e2e: `tests/e2e/active-links.spec.ts` with `routes/links/` uses the user's exact `class="text-sm data-[active=true]:underline" data-active={String(...)}`, a boolean `data-active`, an `aria-[current=page]:` link, `activeClass` and `aria-current={false}`, across hydration and client navigation, in the dev and start configs. The fixture has no Tailwind, so `global.css` carries the rules Tailwind generates for those variants.
- Suites on the final tree (rebased on 73b49f8): `bun run check` clean; `bun run test` 3724 pass, 15 skip, 0 fail; `bun run test:e2e` dev 205, blog 22, production 71, start 32, all passed.
