# PRD-140 solution note

## What shipped

- **`persist` on `state()` and `store()` (task 1).** A string key (localStorage) or `{ key, storage, version, migrate }`. Values are stored as `{ v, data }` JSON under `fast:<key>`, restored when the primitive is made, and saved once per tick after writes (a microtask). A store persists as one value; any member write, delete or array mutation schedules the save. `migrate` upgrades an older version once and saves it; bad JSON, an unwrapped value, a value of the wrong kind for a store, an older version with no `migrate`, or a `migrate` that throws all read as the initial value. Storage that throws, is missing, or a value JSON cannot hold: the value keeps working in memory, one dev warning. Without `persist` nothing changes. Code: `packages/core/src/reactivity/persist.ts`, hooks in `state.ts` and `store.ts`.
- **No mismatch (task 2).** local and session: if the page is about to hydrate (`#root[data-fast-hydrate]`) or is hydrating, the stored value waits and `hydrateApp()` / a navigation partial's `_hydrateInto()` apply it after mount lifecycles. cookie: on the server `.value`, `peek()` and a store's root read the request's cookie per request through a probe `ssr/render.ts` installs over `serverStorage`, the same request cookies `preference()` reads; a cache fill reads nothing and renders the initial value. The render lists the cookies it read in the hydration state (`__fastPersisted`), so the browser reads that cookie at once and hydrates with the server's value; a cached page has no list, so the cookie is applied after hydration like local storage. Values over 4 KB (name plus encoded value) are not saved, with a dev error. Server writes stay ignored with the PRD-117 warning.
- **Tabs, e2e, docs (task 3).** local syncs through the `storage` event, cookie through a `BroadcastChannel` (`fast-persist`); session does not sync. A synced value is applied without being saved back. Listeners made inside a part of the page are removed with it (`onScopeDispose`). e2e `tests/e2e/persisted-state.spec.ts` over fixture routes `/persisted` (ssr) and `/persisted/cached` (static), in fast dev and fast build + start. Docs: "Persisting" in `state.mdx` and `store.mdx`, the cookie row and pattern 5 in `server-and-shared-state.mdx`.

## Decided

| Decision | By |
|---|---|
| API, three storages, cross-tab, version and migrate, opt-in | User, 2026-10-23 |
| Cookie name `fast-state-<key>`, not `fast:<key>`: RFC 6265 cookie names are tokens and cannot hold `:`. Storage keys keep `fast:` | PM, not asked |
| The server lists a cookie in `__fastPersisted` only when the request sent it; with none, the browser applies whatever it holds after hydration. A bare render outside a request can never make the browser read a cookie the server did not render | PM, not asked |
| Duplicate keys are a dev `console.error`, not a throw, compared by the file that made the state (not the line): a component made twice, or a module `fast dev` reloads after an edit moved the line, is not a duplicate. Two persisted states with one key in the same file go unreported. Keys are per storage, so `local:x` and `cookie:x` do not clash | PM, not asked |
| `migrate`'s `old` is `any` (an inline lint disable): the PRD's example reads `old.compact`, and the stored value of an older version has no type here. `migrate`'s return and the option use `NoInfer<T>`, so they never widen `T` | PM, not asked |
| A store restore or another tab's write replaces members one by one through the proxy (keys missing from the stored object are deleted), so only readers of changed members update | PM, not asked |
| Another tab clearing a key brings back the initial value (a JSON copy taken at creation, since a store's initial object is edited in place) | PM, not asked |
| No CLI change: dev and start already run renders inside the request's `serverStorage` scope with its cookies, which the core probe reads | PM, not asked |
| create-fast untouched: no template ships a theme toggle (checked `packages/create-fast/templates`) | PM, not asked |
| The docs point a setting applied to `<html>` on every page, cached pages included, to `preference()` (PRD-144), since a cookie-persisted state on a cached page applies after hydration | PM, not asked |

## What running it found

- happy-dom keeps no cookies at `about:blank`; the tests set a URL first.
- Bun's transpiler folds `const x = f(); return x;` into a tail call and JavaScriptCore drops tail-call frames, so the creation site of a state made by `return state(...)` in a helper is the helper's caller. Harmless for the duplicate check; the test fixture avoids it.
- The hydration registry is never cleared between hydrations, so reading the cookie list from it would leak a page's list into a later navigation partial. Hydration now hands its own state to `persist` (`_beginPersistedHydration`) before components run.
- Adding fixture routes changes the SSR golden test's page list; `packages/compiler/tests/fixtures/ssr-golden-keys.json` gains the four `/persisted` entries.
- Not built: same-tab sync between two instances of one key (a component rendered twice keeps two values), configurable cookie attributes, `pick`, async adapters (out of scope).

## Counts

- `bun run test`: 5524 pass, 16 skip, 2 fail (the known bench CSP nonce tests). New: 30 tests in `packages/core/tests/reactivity/persist.test.ts`, 17 in `packages/core/tests/ssr/persist-ssr.test.ts`.
- `bun run check` clean.
- e2e: fast dev 307 passed (`playwright.config.ts`, 4 new); fast build + start 75 passed (`playwright.start.config.ts`, 4 new); `playwright.production.config.ts` 80 passed.

## Bundle cost (found merging, 2026-11-01)

The first version imported `persist.ts` from `state.ts` and `store.ts`, so every app shipped it (landing-v2: +2.8 KB gzip) whether it persisted anything or not. Now:

- `reactivity/persist-hook.ts` is what every page carries: the hook state() and store() call, the hydration bookkeeping, and the server's request-cookie plumbing.
- `reactivity/persist.ts` registers itself when imported. The CLI imports it on the server; `fast dev` loads it on every page; a build adds it to the client entry only when the app's source contains `persist:` (`packages/cli/src/persist-usage.ts`). A `persist` option the scan cannot see still works: the code is fetched on first use, the state starts from its initial value, and a write made meanwhile is kept and saved (`tests/reactivity/persist-lazy.test.ts`).
- landing-v2 (no persist): 37,130 B gzip on main, 38,402 B now (+1.3 KB, from +2.8 KB). `apps/landing-v2/data/numbers.ts` re-measured. The remaining cost is the hook, the hydration bookkeeping and the store wiring; moving more behind the load was judged not worth the extra machinery (PM, not asked).
