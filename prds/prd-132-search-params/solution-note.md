# PRD-132 solution note

## What shipped

- `packages/core/src/router/search-param.ts`: `searchParam(name, options)` and `searchParam.array(name, options)`, exported from `@fast/core` with `SearchParam`, `SearchParamOptions`, `SearchParamArrayOptions`, `SearchParamWriteOptions`. The URL is the only store: `.value` parses `url.href` (the request URL on the server, through the existing request scope), `.peek()` reads untracked, `.subscribe()` goes through a `compute()`. The object is branded with `markSignal`, so JSX, `compute()` and `_unwrapImported` treat it as a signal. Parsed values are cached per distinct query text, so an array reader gets the same array until the key changes.
- Typing: no options gives `string | null`; `default` gives the default's type (`{ default: 1, parse: Number }` and `{ default: 1 }` are both `number`); `parse` without a default gives `T | null`; arrays are `readonly T[]`. Checked by `packages/core/tests/router/search-param-types.test.ts` under `tsc`.
- `packages/core/src/router/url.ts`: `_writeShallowHref(href, { push, reload })` sets the url store's href, so every `url` and `searchParam()` reader updates, and queues one `replaceState`/`pushState` per tick (a push anywhere in the tick makes it a push). It never touches `pending`, `from`, `to` or the hash-scroll machinery. `_routeKey()` is the pathname + search a loader or server-nav page was rendered for: a shallow write moves the URL but not the key, so the Outlet (which now keys on `_routeKey()` instead of the raw href) keeps the page and fetches nothing. `reload: true` clears the key, so the Outlet re-runs the loader with the new query. `navigate()` clears it too.
- Back and Forward: each shallow history entry records its route key in `history.state.__fastRouteKey`. On popstate, an entry whose key equals the one on screen keeps the page (only the query changed); any other entry renders for its own URL as before.
- `bind:`: `packages/core/src/dom/binding.ts` exports a `BIND_WRITE` symbol. A box that has one receives `(value, typing)` instead of a `.value =` write; `typing` is true for input events on text and number controls. `searchParam()` uses it to debounce typing (`debounce`, 300 ms default, `0` off). The compiler treats `searchParam(...)` and `searchParam.array(...)` as writable signal factories, so `{q}` reads `q.value` and `bind:value={q}` passes the signal through; an imported one passes `_bindSource` as any box does.
- Server: a write is ignored through `ignoredServerWrite("searchParam")`, the PRD-117 warning in `fast dev`.
- Docs: new `docs/routing/search-params.mdx` (five sections), linked from `docs/README.md` and from `navigation.mdx`, whose tab-bar example now uses `searchParam("tab", { default: "all", history: "push" })`.
- e2e: `tests/e2e/fixture-app/routes/search-params/index.tsx`, a loader page with a debounced search box, push pagination and a `reload: true` select. `tests/e2e/search-params.spec.ts` (dev: SSR from the request query, debounced typing with no fetch and the same page instance, push and Back/Forward with no fetch, reload with one `/__fast/data` fetch) and `tests/e2e-prod/search-params.spec.ts` (the same flow against the built app).

## Decided

- The Outlet's page key became "the URL the page's data was rendered for" rather than a flag on the write: it answers shallow writes, Back/Forward over them and `reload: true` with one rule, and a later `navigate()` to the same URL still loads (implementer, 2026-10-19).
- A write updates the url store at once and only the history call waits for the tick, so `q.value = "x"; q.value` reads `"x"` and `batch()` notifies readers once (implementer, 2026-10-19).
- `parse` is inferred from a string, number or boolean `default`; any other default without `parse` throws when the param is made. A value that throws or parses to `NaN` reads as the default; in an array it is dropped (implementer, 2026-10-19).
- A repeated key read by `searchParam()` gives the last value, as `url.query` does (implementer, 2026-10-19).
- Debounce applies to typing only: a `<select>`, checkbox or radio bound to a `searchParam()` writes at once, since there is nothing to wait for (implementer, 2026-10-19).
- A `bind:` write still waiting for its debounce is dropped if the pathname changes first, so typing never lands on the next page (implementer, 2026-10-19).
- The written key keeps its position among the others; the rest of the query is re-serialized by `URLSearchParams`, which may normalise its encoding (`%20` to `+`) (implementer, 2026-10-19).
- No `""` special case: a search box should use `default: ""`, which leaves the key out when cleared. Documented (implementer, 2026-10-19).
- A popstate listener from a url store that `_reinitUrlStore()` replaced (only tests do that) now does nothing; it used to write its stale store, which drove stale Outlets in the same test file (implementer, 2026-10-19).

## Review fixes (2026-10-19)

- A navigation to the URL a shallow write already moved to (a link to `?page=2` after `page.value = 2`) loads that URL's data. The Outlet subscribes to the route key as well as the href, the key is a signal made with each url store, and `navigate()` clears it and writes the href in one `batch()`. Unit test in `layout-outlet.test.ts`, e2e "a link to the URL a write already shows loads that URL's data".
- `BIND_WRITE` now hands each bound element its own `BoundWriter` (`write`, `flush`, `cancel`). A pending debounced write is written at once on blur and on Enter, cancelled when the element unmounts (`_onElementUnmount`, an internal list in `events.ts` run by `fireUnmountLifecycles` beside the element's own `onUnmount`, which it never replaces), and dropped when any navigation started meanwhile (`navigate()`, Back, Forward), counted by `_navigationCount()`. A direct `.value =` write cancels every pending one.
- `searchParam.array` with a non-empty default writes `[]` as the key with an empty value (`?tag=`) and reads that back as `[]`. With an empty default `[]` still removes the key. A lone empty value always reads as `[]` (implementer, 2026-10-19).
- Writing `NaN` removes the key, so the param reads as its default; `NaN` items are dropped from a number array (implementer, 2026-10-19).
- Docs: the options table and the How to use notes cover all four.

## What running it found

- The PRD-131 icons fixture pages (`tests/e2e/fixture-app/routes/icons/`) were never on `main`: a global gitignore rule `Icon?` matches the directory, so the SSR golden test and the pre-commit hook failed on a clean checkout. Restored from the PRD-131 worktree and added with `-f` in its own commit.
- The SSR golden key list gained the two `/search-params` entries.

## Counts

- `bun run test`: 3678 pass, 15 skip, 0 fail (31 new unit tests in `search-param.test.ts`, 4 in `layout-outlet.test.ts`, 4 compiler, plus the type fixtures).
- `bun run test:e2e`: dev 198, blog starter 22, production 71, start 27, all passed.
- `bun run check`: clean.
