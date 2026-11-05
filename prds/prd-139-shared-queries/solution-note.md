# PRD-139 solution note: queries with the same key share one request and one result

## What shipped

- **Browser (task 1):** keyed queries share one entry while any query on the key is live: one request, the same `data`, `loading`, `error` and `status`. `refetch()` and `mutate()` on any member update all. The request is aborted and the entry dropped only when the last member is disposed. Unkeyed queries take the old path with no map lookup.
- **Server (task 2):** within one request, keyed queries share one run and one hydration entry, held in a `WeakMap` keyed by the request. Outside a request (module init, builds, tests) nothing is shared. The client adopts the server's result for a key once per page load.
- **Off switch and warning (task 3):** no key, or `share: false`, behaves as before. `fast dev` warns once per key and pair of call sites when two queries share a key with different getters, naming both sites and suggesting `share: false`. e2e fixture `tests/e2e/fixture-app/routes/shared-query/` (dev and prod), docs in `docs/reactivity/query.mdx` ("Sharing by key").
- **Review fixes:**
  - Every client build defines `process.env.NODE_ENV` (`packages/cli/src/build-define.ts`). Production bundles drop query's dev code, and `_isDev()` is false in production browsers. Before, it was true in every browser.
  - Server bundles and `--compile` binaries read `NODE_ENV` at run time. Before, `Bun.build` froze it to the build machine's value.
  - `jsx` and `jsxs` pass components the same `children` as `jsxDEV`.

## Decided

| Decision | By |
|---|---|
| Share in-flight and result by key; browser across mounted components, server per request; opt-in by key | user, 2026-10-23 |
| Re-runs use the first live query's getter at that moment | PM, not asked |
| `mutate()` on a disposed member still writes the shared entry while others are live | PM, not asked |
| The warning needs different call sites and different getter source text, so two copies of one component never warn | PM, not asked |
| Fix `_isDev()` at the root (build-time `NODE_ENV`), not only in query | PM, not asked |
| `jsx` follows `jsxDEV` children semantics, since every app path used `jsxDEV` until now | PM, not asked |

## What running it found

- **Behaviour change for existing apps:** every keyed query without `share: false` now fetches fresh on back-navigation, where it used to reuse the first load's boot state. Keyed `share: false` queries keep the old behaviour.
- **Server bonus:** a component query whose key matches an awaited module-level query now renders that data on the server instead of its loading state.
- **Production builds:**
  - Before this PRD, production browsers ran every dev warning (hydration mismatch, control flow, persist). Those now read false, but their message strings still ship, because Bun only drops a dev branch when the check is written in place.
  - Built servers had `NODE_ENV` frozen to "development". Flows `link()` without `server.origin` and `advance()` checks now fire under production, as designed.
- **Production JSX runtime:** defining `NODE_ENV` switched production clients to Bun's `jsx`/`jsxs`. That saves about 16 KB raw over the fixture's 699 call sites. It also exposed a children mismatch (`[]` against `undefined`), now fixed and covered by `tests/e2e/childless.spec.ts`.
- **Getter ownership:** after the first query goes, its tracked dependencies stay linked until the next re-run moves to the next member's getter.
- **Tests:**
  - New fixture pages need `packages/compiler/tests/fixtures/ssr-golden-keys.json` updated.
  - Main had 2 failing bench tests from PRD-77 nonces, which blocked every commit. They were fixed in `6a57e78c`.
  - Serial `bun test packages/core` now shows about 62 cross-file false failures, up from about 41. `bun run test` is clean.
- **Not done:** the dead dev-warning strings in `h.ts`, `control-flow.ts`, `persist.ts` and `hydrate` still ship in production bundles.

## Counts

- `bun run test`: 5619 pass, 0 fail. `bun run check`: clean.
- e2e: dev 312, prod 84, start 75, binary 84 passed.
- Fixture client JS: 291,058 bytes before, 276,006 bytes after (gzip 72,565 to 71,781), including the two new fixture pages.
