# PRD-125 solution note

## What shipped

- `packages/core/src/router/title.ts`: one resolver, `resolveTitle()`, used by `fast dev`, `fast start`, the static build, the nav partial and the client. `DEFAULT_TITLE`, `isTitleTemplate()` and `assertTitleTemplate()` are shared from it; a layout module can carry its `file`, so a bad template error names it.
- Config: `fast.config.ts` `title` and `titleTemplate` are checked at load (`packages/cli/src/title-config.ts`) and written, escaped, into every shell.
- SSR, ISR, PPR and static pages resolve the title after the loader runs; cached entries keep it. The nav partial sends the resolved title, and "Fast App" or the config title when nothing sets one.
- Client navigation (`packages/core/src/router/client-title.ts`, wired in `layout-outlet.ts`): every page render the client does sets `document.title` with the same resolver; hydration leaves the server's title. The dev boot script and the build's client entry register each page's `title` and its layouts' `title`/`titleTemplate` (named imports only when the route scan saw the export, so no bundler warning and no browser SyntaxError), and call `setTitleConfig()` with the config keys. `@fast/core/client` exports `setTitleConfig` and `resolveTitle`.
- The route scan records layout export names (`RouteIndex.layoutExports()`).
- Docs: `export-based-routing.mdx` (Page titles section), `layouts-outlets.mdx`, the getting-started curl, PRODUCT.md. create-fast writes the app name as the config `title` and into the root layout's `titleTemplate`; template pages export titles. The blog starter and the website set a config fallback, a layout template and page titles (the blog article's from loader data).

## Decided

- A page exporting `titleTemplate` warns once, naming the file (PM, 2026-10-18). It rides the unknown-export notifier, so `fast build` warns too and `routes.warnUnknownExports: false` turns it off.
- A nav partial with no title anywhere sends the full-load default (PM, 2026-10-18); client-mode navigation does the same, so a tab never keeps a stale title.
- A malformed layout `titleTemplate` is caught at startup (PM, 2026-10-18): a string literal by the route scan (`fast dev` and `fast build` exit 1, and an edit in dev fails the table like any route error), a computed value by `fast start` when it loads the built layouts. The per-request check stays for a computed value in dev; its 500 now names the layout file. On the client a bad template is logged and the title left alone, so navigation never breaks.
- Riffline, named in the migration list, no longer exists in the repo, so nothing was changed for it.

## What running it found

- A compiler bug: adding `__fastDevName` (or any injected symbol) to a multi-line `@fast/core` import ending in a trailing comma produced `, ,`, so the page failed to compile in dev. Surfaced by the blog article page importing `TitleContext`; fixed in `packages/compiler/src/index.ts` with a test.
- `</title><script>` in loader data was already inert in all three places; the review gap was the missing tests, now added.
- Flaky `watchFastUpdates() - stop()` test: macOS FSEvents delivered the write `beforeAll` made just before the watcher opened, giving two reports (failed 5 of 8 runs alone). The test now waits for the watcher to go quiet, changes a distinct file and polls; 20/20 runs. Not a code bug.

## Counts

- `bun run test`: 3483 pass, 15 skip, 0 fail (3498 tests, 256 files).
- `bun run test:e2e`: dev 191, blog starter 22, production 70, start 24, all passed.
- `bun run verify:scaffold`: 230/230 checks.
- `bun run check`: clean.
