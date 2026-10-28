# PRD-117 solution note

Merged `c794755` into `feat/prd-117` on 2026-10-17 (commits `080cfb5` to `c794755`).

## What shipped

- On the server, writes to `state()` and `store()` in any scope are ignored and reads return the
  initial value: setters, nested members, array mutators, `delete`, `Object.defineProperty`,
  `Object.setPrototypeOf` (a non-configurable `defineProperty` is refused with a TypeError, the store
  unchanged). `fast dev` warns once per write site. Fast's own signals (`url`, `query()` internals) are
  marked `_serverWritable`. `form()` writes are ignored too (forms are built on `state()`).
- `compute()` on the server reuses its value only within one request (request key held by `WeakRef`);
  a module-level `compute(() => url.pathname ...)` is correct per request. `query()` runs once per
  request and never at startup.
- `<Show>`, `<Switch>` and conditionals record their branch in the closing comment (about 10 bytes);
  hydration swaps a branch that differs and dev warns.
- `url` on the server: the request's own URL in pages, loaders, middleware and `rpc()`; the neutral
  default `http://localhost/` with a dev warning anywhere with no request scope (API handlers without
  middleware, sockets), never another request's URL. Pre-rendering runs in a page scope.
- Off switch `server: { constantState: false }` restores mutable process-wide server state with the
  PRD-116 warning; same-request module computes re-run after a write there.
- Docs: the server-state guide and the state, store, compute and query pages; raw `Map`/`Set`/`Date`/
  class instances inside a store are documented as not covered.

## Decided

- The user's model: constants on the server, reactivity in the browser; writes ignored plus a dev
  warning (option a). It replaced a request-scoped `shared()` design before any code was written.
- PM, on review: close every path where `url` could return another request's URL (found by review:
  middleware and `rpc()`, then API handlers and sockets, the last one with `?token=secret` in a test).

## What running it found

- Reviews (Sonnet): CHANGES NEEDED (store `defineProperty` bypass; process-wide url singleton read by
  middleware, rpc, API handlers and sockets; off-switch staleness; compute retaining the last request),
  then PASS.
- SSR bench (oha, 10 s, 100 connections, interleaved, lock held): medians 33,971 vs 33,146 and
  33,529 vs 33,313 req/s before vs after (0.976, 0.994); the lead swapped between runs, read as noise.
- Flipped tests pinned the old leaking behaviour (`state.test.ts`, `store.test.ts`, the lifetime and
  mismatch tests); two test setups wrote state in SSR mode and now run as the browser.
- An Android emulator held the machine at load 40 to 90; implementers waited, the user closed it.
- Merged tree: check clean, unit 3283 pass 0 fail, e2e root 179, blog 21, prod 68, start 20, website 25,
  `verify:scaffold` 230/230 (implementer).

## Open questions for the user (from testing)

1. A page writing a store its layout reads now renders the initial value on the server (layout shift):
   warn on that pattern, and add page `meta` for layouts as the fix?
2. Defaults written during render (`form.name = data.name`) show the initial value on the server:
   allow writes to state created inside the same render (safe, per render)?
3. The `push` warning names `items.3`, not "push on items": friendlier wording?
4. A write of the same value still warns: stay quiet when unchanged?
5. A server library that caches in a `store()` silently stops persisting: name the library's line too?
6. About 10 bytes per conditional closing comment: accept?
7. API handlers read `url` as the neutral default: fine, given `ctx.url`?
