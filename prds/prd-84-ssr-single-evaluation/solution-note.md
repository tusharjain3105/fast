# PRD-84 solution note

All three tasks are done.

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
- **Task 3** (merged as `d7c3976`, commits `9dcab32` to `d397a67`): the server
  writes `<!--r:E.S.C-->` before each `For` row and one after the last (event,
  reactive-text and control-flow id counters), plus `:key` for keyed rows
  (URI-encoded, `-` as `%2D`). Hydration adopts or removes whole rows (element,
  fragment, `Show`-root, nested `For`), sets its counters from each boundary so
  ids after the list match the server, and rebuilds a row whose key differs.
  About 14 bytes per row plus the encoded key. Lookups are scoped to the root
  being hydrated, so a nav partial never adopts a layout's list. Markup with no
  boundaries (old cached HTML) is rebuilt after hydration with ids still
  matching.
- `For`'s `update()` now tracks rows rather than single nodes: client-rendered
  fragment, `Show` and nested `For` rows work (they threw before), and creating,
  reversing and replacing 10k rows got 2.5 to 8x faster; clearing is 1.27x slower.
- Docs: an unkeyed `For` matches by index, and neither keyed nor unkeyed `For`
  re-renders a row whose item changed in place.

## What running it found

- Before the fix the getter ran twice in SSR and the website's search modal
  bound its overlay to a result link, so it never opened.
- The first task 3 attempt counted elements instead of rows and deleted
  fragment rows and a `Show`-root row's closing marker; the review caught it.
  It also showed that ids after a `For` shift whenever the client renders fewer
  rows than the server (FR5).
- The second attempt scoped nothing to the hydration root: a nav partial's
  `For` at `cf0` adopted the layout's `for:cf0` list and deleted its rows. A
  lone UTF-16 surrogate in a key made `encodeURIComponent` throw during SSR; such
  a row now gets a key-less boundary.
- `For` never fires `onUnmount` for removed rows (PRD-87 task 2).
- A separate, older bug surfaced in the review: a compute read early during a
  flush loses its pending notification (PRD-86).
