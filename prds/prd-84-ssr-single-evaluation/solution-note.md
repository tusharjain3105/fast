# PRD-84 solution note

Tasks 1 and 2 are done; task 3 (For by row) is in progress.

## What shipped

- **Task 1** (merged as `96c5ac9`, commit `6b5a9e8`): a stale compute's `peek()`
  now evaluates and caches, so `flattenReactive` and the render read one value
  and each reactive child's getter runs once during server rendering. Event ids
  are contiguous from `e0` and match hydration.
- **Task 2:** the apps/blog "list rendered twice" bug has a separate cause, in
  `For`'s hydration (leftover server rows), now FR4 and task 3.

## Decided

- Cache in `peek()` rather than reading once at each call site: it fixes string
  SSR, DOM SSR, the hydration child path and the five `flattenReactive` callers
  in `control-flow.ts` at once. A compute that is only ever peeked now stays
  subscribed to its dependencies (about 100k retained functions for 20k
  throwaway computes in a probe), the same rule `.value` has.
- `For` hydrates by row using per-row boundary markers (task 3).

## What running it found

- Before the fix the getter ran twice in SSR and the website's search modal
  bound its overlay to a result link, so it never opened.
- The first task 3 attempt counted elements instead of rows and deleted
  fragment rows and a `Show`-root row's closing marker; the review caught it.
  It also showed that ids after a `For` shift whenever the client renders fewer
  rows than the server (FR5).
- A separate, older bug surfaced in the review: a compute read early during a
  flush loses its pending notification (PRD-86).
