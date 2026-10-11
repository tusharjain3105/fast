# PRD-95 solution note

Task 1 is done (merged as `39b7d17`, commits `f3ed933`, `5cffa9e`); task 2 is next.

## What shipped (task 1)

- The compiler wraps `<ErrorBoundary>` children in a thunk, and an element or fragment `fallback`;
  identifier, call and function fallbacks and a single function child are left as written.
- `ErrorBoundary` takes a control-flow id and SSR writes `<!--eb:cfN-->...<!--/eb:cfN:E.S.C-->`
  (or an `:err:` opening marker when it fell back). Hydration follows the server's result and sets
  the id counters from the markers, so ids after a boundary stay aligned when server and client
  disagree; a client-only throw swaps to the fallback after hydration with a dev warning.

## What running it found

- A boundary written in JSX caught nothing before: the compiler wrapped only `<Show>` and `<Match>`
  children, so a child component ran before the boundary existed.
- The first fix broke identifier fallbacks and function children; the review caught both.
- `_isDev()` reads `process.env.NODE_ENV`, which is undefined in the browser, so production builds
  print dev warnings (older behaviour, logged as a loose end).
- `<Show>`/`<Match>` with a single function child are still double-wrapped, and a `<Show>` fallback
  made with JSX at module level is escaped as text in SSR (both older, logged).
