# PRD-133 solution note

## What shipped

- `data-*` is never reserved. The `data-active` special cases are gone from `h.ts` (server and client), the SSR compiler (`ssr-templates.ts`) and `layout-outlet.ts`. Booleans and numbers render as their text; `null` and `undefined` leave the attribute out on every path. Typed `MaybeReactive<string | number | boolean | null | undefined>` on HTML and SVG elements.
- `packages/core/src/dom/active-link.ts`: before `h()` renders an `<a>`, `activeLinkProps()` adds a reactive `aria-current` (`"page"` when the href path equals `url.pathname`, query and hash ignored) and folds `activeClass` into a reactive `className`. Because both are ordinary reactive props, the server writes the current value, hydration subscribes and navigation updates them with no new mechanism.
- Off switches: an `aria-current` on the link wins (`false` included); `routes: { ariaCurrent: false }` in `fast.config.ts` (in `CONFIG_KEYS`, `FastConfig`, the validator and the docs table) calls `setAriaCurrent(false)` on the server and in the generated client entry.
- Dev hint: a `data-active` that is not `"true"`/`"false"` prints one warning pointing at `activeClass`.
- Docs: `docs/routing/navigation.mdx` (active links table, Tailwind patterns, migration); `docs/tooling/cli-and-compiler.mdx`; `PRODUCT.md`. `apps/website` moved to `activeClass`.

## Decided

- `null`/`undefined` are omitted for `aria-*` too, not only `data-*`; they used to render as `"null"`/`"undefined"` (implementer, 2026-10-19).
- The SSR compiler leaves every `<a href>` to the runtime, which knows the request URL; such links are no longer string templates (implementer, 2026-10-19).
- Every internal link now carries a `data-fast-ev` hydration marker, since its `aria-current` is reactive. Markers after a link are numbered one higher than before (implementer, 2026-10-19).
- An inactive `activeClass` link with no other class renders `class=""` (implementer, 2026-10-19).
- TypeScript does not check hyphenated JSX attributes against an index signature, so `data-x={{}}` still type-checks; booleans, numbers and reactives are accepted (implementer, 2026-10-19).

## What running it found

- Unit: `packages/core/tests/dom/active-link.test.ts` (11: data-* on all paths, the user's pattern, aria-current with query and hash, activeClass beside a reactive className, user aria-current, the config switch, the dev hint, hydration then navigation), `active-link-types.test.tsx` (tsc), a compiler test proving both compile targets render the same marks, and `packages/cli/tests/active-link-config.test.ts`.
- e2e: `tests/e2e/active-links.spec.ts` with `routes/links/` uses the user's exact `class="text-sm data-[active=true]:underline" data-active={String(...)}`, a boolean `data-active`, an `aria-[current=page]:` link, `activeClass` and `aria-current={false}`, across hydration and client navigation, in the dev and start configs. The fixture has no Tailwind, so `global.css` carries the rules Tailwind generates for those variants.
- Suites on the final tree: `bun run test` 3668 pass, 15 skip, 0 fail; `bun run test:e2e` dev 199, blog 22, production 70, start 32, all passed; `bun run check` clean.
