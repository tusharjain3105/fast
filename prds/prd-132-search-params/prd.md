# PRD - PRD-132: `searchParam()`: writable, typed query-string state

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler` (bind:)
**Depends on:** PRD-117 (server constants), PRD-123 (read-only state types)
**Approved:** 2026-10-18 (user: option a)

## Overview

`url.query.tab` reads the query string reactively, on the server per request too. Writing it means
building a URL by hand and calling `navigate()`, which runs a full navigation with loaders. Every
search box, pagination, filter and sort needs that boilerplate, everything is a string, and there are no
defaults or debounce.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Name | `searchParam(name, options?)` from `@fast/core`; `searchParam.array(name, options?)` for repeated keys | `queryState` (clashes with `query()`); `useSearchParams` |
| Shape | Behaves like `state()`: `.value` get/set, `.peek()`, `.subscribe()`, works with `compute`, JSX and `bind:` | A getter/setter pair |
| Typing | `string \| null` without options; with `default`, the default's type; `parse`/`serialize` for custom types (number, boolean, date, enums) | Strings only |
| History | `history: "replace"` by default; `"push"` per param | Always push |
| Loaders | A write updates the URL and `url.query` readers without a navigation or server round trip; `{ reload: true }` re-runs the route's loader | Always navigate |
| Defaults in URL | A value equal to its default (by `serialize`) is removed from the query string | Always written |
| Debounce | Writes through `bind:` debounce at 300 ms by default (`debounce: ms`, `0` off); direct `.value =` writes are immediate | No debounce |
| Several writes | Writes in one tick or `batch()` produce one history update | One per write |
| Server | Reads the request URL (correct first-load HTML); writes are ignored as for `state()` (PRD-117) | |
| Other params | Unrelated query keys and the hash are preserved | |
| Off switch | Opt-in: a new function; `url.query` and `navigate()` unchanged | |

## Functional requirements

**FR1** `searchParam("q")` reads `?q=`, and `q.value = "x"` updates the URL (replace) and every reader, with no loader re-run.
**FR2** `default`/`parse`/`serialize` type and convert values; a default value is omitted from the URL; `searchParam.array` handles repeated keys.
**FR3** `bind:value={q}` on an input debounces writes; `history: "push"` creates entries and Back restores the value.
**FR4** `{ reload: true }` re-runs the route loader with the new query.
**FR5** SSR renders from the request's query; hydration matches; server writes are ignored with the PRD-117 dev warning.

## Testing

- Core unit tests for parsing, defaults, arrays, batching, history mode, server behaviour.
- e2e: a search box with debounced `bind:`, pagination with push and Back, a filter with `reload: true`.

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-20 | Compared with nuqs: built-in parsers, value at once with a throttled URL, typed links, no groups yet, repeated keys (user: 1a, 2a, 3a, 4a, 5a) | The Debounce row above is superseded: typing updates readers at once and only the history call waits. Parsers, throttle and links ship in PRD-135 | PRD-135 |
