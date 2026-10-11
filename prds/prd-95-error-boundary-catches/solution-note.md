# PRD-95 solution note

Both tasks are done. Task 1 merged as `39b7d17` (commits `f3ed933`, `5cffa9e`).

## What shipped (task 1)

- The compiler wraps `<ErrorBoundary>` children in a thunk, and an element or fragment `fallback`;
  identifier, call and function fallbacks and a single function child are left as written.
- `ErrorBoundary` takes a control-flow id and SSR writes `<!--eb:cfN-->...<!--/eb:cfN:E.S.C-->`
  (or an `:err:` opening marker when it fell back). Hydration follows the server's result and sets
  the id counters from the markers, so ids after a boundary stay aligned when server and client
  disagree; a client-only throw swaps to the fallback after hydration with a dev warning.

## What shipped (task 2)

- An owner scope (`packages/core/src/reactivity/owner.ts`): a module-level current owner, set by
  `ErrorBoundary` while it builds its children. Each build (the first, and each reset) is a fresh
  scope with `building` and `gone` flags.
- `compute()` reads the owner once at creation. An unowned compute keeps `flushSubscribers` as its
  flush; an owned one gets a guarded wrapper, chosen once, so the flush is still one stable
  reference and batch dedup is untouched. `state().subscribe()` and `compute().subscribe()` wrap
  the callback only when an owner is current. Code with no boundary runs no extra `try`.
- A guarded flush or callback runs under its owner, so a `<Show>` swapping branches inside the
  subtree after mount creates computes that belong to the same boundary.
- `handle(err)`: rethrows while the scope is building (the boundary's own `try` takes it), drops
  the error once the scope is gone, otherwise swaps the subtree for `fallback(err, reset)`.
- The fallback is built under the outer owner, so a throw from it, at once or later, goes to the
  next boundary out; with none, it reaches the trigger. That includes the fallback swapped in after
  a client-only throw during hydration.
- A client-rendered boundary now has an end comment (`/error-boundary`) as well as its anchor, so a
  swap and a reset know the region; a hydrated one uses the server's markers.
- Docs: `docs/components/error-boundary.mdx` and the website's Error Boundary section say what is
  caught (build, computes, subscribe callbacks) and what is not (handlers, timers, promises). The
  website text used to claim `query()` rejections were caught; they never were.
- e2e: `/error-boundary/widget` in the fixture app is the user's widget, with `?start=` and `?next=`
  pinning the rolls.

## Review follow-up (task 2)

- Retired content: `<Show>`, `<Switch>`, `<For>` and `conditional()` capture the owner at creation
  and build each branch, case or row under a child scope that forwards to it; clearing it marks the
  scope gone, and a gone scope drops its errors. An owned compute gives each getter run a child
  scope retired by the next run, because the compiler turns `{cond && <Widget />}` into a compute,
  not `conditional()`. A boundary's fallback is its own scope, retired by `reset()`.
- No leak: `state` and `store` notify, and an unowned compute flush, run with no current owner
  when one is set (one read in the common case), and control flow builds under the owner it
  captured. A Show outside every boundary, built by a write from inside one, is unowned.
- A callback subscribed twice inside a boundary still runs once per write.
- With no boundary, control flow creates no scopes, so a retired branch's throw still reaches the
  write as before.
- Benchmark after the follow-up: 87 and 430 ns per write, unchanged.
- Second review: `compute().subscribe()` no longer re-runs a fresh, tracked compute. h() reads
  `.value`, puts that run's nodes on screen and then subscribes; the second run retired the
  scope of what was shown, so a widget built on first mount lost its boundary. A run during SSR
  is still re-run on subscribe. An owned compute guards only its own run now: an unowned
  subscriber of it runs unowned, and each owned subscriber carries its own guard. An old state
  unsubscribe called again no longer drops a newer guard's entry.
- Benchmark after the second review, same session, base / now: 88 / 86 and 430 / 435 ns per
  write.

## What running it found

- Fast has no `effect()` primitive: the effects a boundary must catch are `.subscribe()` callbacks,
  which is also what every DOM binding is.
- Hydration wires reactive text after the component runs, outside any owner. The compute still
  carries its owner, so its throw is caught either way.
- Microbenchmark of state writes, no boundary, median of 9 rounds (ns per write), before and after:
  `state -> subscriber` 88 / 87, `state -> compute -> subscriber` 430 / 430. Inside a boundary the
  second is about 460.
- A long-lived compute leaves one stale scoped effect on its dep per evaluation, so a dep's effect
  set grows with every write (older behaviour; the benchmark uses fresh pairs to avoid measuring
  it). Logged in `ROADMAP-launch.md`.
- `_isDev()` reads `process.env.NODE_ENV`, which is undefined in the browser, so production builds
  print dev warnings (older behaviour, logged as a loose end).
- `<Show>`/`<Match>` with a single function child are still double-wrapped, and a `<Show>` fallback
  made with JSX at module level is escaped as text in SSR (both older, logged).
