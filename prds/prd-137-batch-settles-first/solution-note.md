# PRD-137 solution note

## What shipped

- `packages/core/src/reactivity/batch.ts`: the batch flush runs every pending notify inside one `runPropagation` scope, so every signal written in the batch marks its dependents stale before any subscriber or effect reads them.
- `packages/core/src/reactivity/state.ts`: `state().subscribe` callbacks are queued with `scheduleSubscriberFlush` and run with compute subscriber flushes when the scope ends. A `subscribersOwed` flag stops a subscriber that rewrites its state from delivering the same value twice.
- `packages/core/src/router/url.ts`: comment only. The PRD-135 href-before-route-key order stays as belt-and-braces.
- `packages/core/tests/reactivity/batch.test.ts` (new, 11 tests): two states with a compute over the second, `store()` paths, mixed, a write inside a subscriber, one call per subscriber per batch, a non-batched write still synchronous, throw recovery, cascade-end delivery.

## Decided

- State subscribers are deferred too, not only compute subscribers: without it a state subscriber on the first signal still read a stale compute over the second (implementer, reviewed).
- The PRD-135 reorder in `url.ts` stays (PRD decision). Proof the general fix covers it: with the reorder reverted, PRD-135's two route-key tests pass with this change and fail without it.

## What running it found

- Observable ordering changes, none pinned by an existing test, none breaking a caller (reviewer read about 15 subscribe sites across core: form validators, Outlet, active links, control flow, bindings, hydration):
  - a state written inside an effect or cascade delivers to its subscribers when the cascade ends, not mid-cascade; still before the outer write returns;
  - several writes to one state within a cascade deliver once, with the latest value;
  - the devtools change record fires before subscribers.
- A subscriber that throws during a flush still drops the remaining flushes in that scope, as compute flushes always did (the old batch loop also skipped effects). Depth and pending sets recover; tested.
- Tests needed computes read before the batch: computes are lazy, so an unread compute never shows the stale read.
- The `repo: no Drizzle` unit test is flaky: it can hit a temp `apps/.create-fast-serve-*` folder another test is deleting. A rerun passes.

## Counts

- `bun run test`: 3857 pass, 15 skip, 0 fail (PM rerun; first run hit the flake above).
- `bun run check`: clean. `bun run test:e2e`: dev 214, blog starter 22, production 75, start 32, all passed.
- Self benchmark, branch vs main, one run each: every timing within spread (update/bindings=10000 all 18.85 vs 18.40 ms, hydrate/rows=1000 93.39 vs 93.79 ms, ssr/rows=1000 914 vs 927 us); bundle +29 B gzip.
