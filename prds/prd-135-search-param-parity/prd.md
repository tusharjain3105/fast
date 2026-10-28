# PRD - PRD-135: `searchParam()` parity with nuqs: built-in parsers, throttled URL, typed links

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler` (bind:), `docs/`
**Depends on:** PRD-132 (`searchParam()`, shipped 2026-10-19)
**Approved:** 2026-10-20 (user: 1a, 2a, 3a, 4a, 5a)

## Overview

PRD-132 shipped `searchParam()`. Measured against nuqs, the library Next.js apps use for the same job,
three gaps remain:

- **Types beyond string, number, boolean** need hand-written `parse`/`serialize`. nuqs ships
  `parseAsInteger`, `parseAsIsoDate`, `parseAsStringLiteral`, `parseAsJson(schema)` and more.
- **Typing into a bound input holds the value back 300 ms** (`search-param.ts` `makeBoundWriter`), so
  everything on the page reading the param lags the input. nuqs updates the value at once and throttles
  only the URL. Direct writes are coalesced per tick but not throttled, so a slider written per
  `input` event calls `replaceState` on every frame; Safari throws after 100 calls in 30 seconds.
- **Links** to another page of results are built by hand. nuqs has `createSerializer`. A server-rendered
  `<a href>` built from the same param is what makes pagination work before the script loads and lets
  crawlers follow it.

Where Fast already leads, and stays: no adapter or provider, only the nodes that read a param update
(a React hook re-renders its component), one call for server and client, `bind:` two-way.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Built-in parsers | `searchParam.int`, `.float`, `.boolean`, `.date`, `.oneOf(values)`, `.json(schema)`. Each is a `{ parse, serialize }` pair spread into the options: `searchParam("page", { ...searchParam.int, default: 1 })`. Works with `searchParam.array` too (user 1a) | `parse`/`serialize` only; a separate `type:` option |
| Parser formats | `int`: base-10 integers only (`"1.5"`, `"1e3"` fail). `float`: finite numbers. `boolean`: `"true"`/`"false"`. `date`: `YYYY-MM-DD`, a `Date` at UTC midnight. `oneOf(["new", "top"] as const)`: the literal union. `json(schema)`: `JSON.parse`, then any Standard Schema validator (zod, valibot, arktype); a validator that returns a Promise throws when the param is made, with the param's name | nuqs's `isoDateTime`, `hex`, `timestamp` (later, on request) |
| `int` writes | A non-integer written to an `int` param is rounded (`Math.round`), as nuqs does, so a computed page number never writes a broken URL (user 2026-10-20: 1a) | Write as is and read back as the default |
| Connect to a store | Docs recipe in task 3: mirror a `store()` field to a param with two `.subscribe()` calls, the URL wins on first load. A `searchParam.link()` helper waits for the groups PRD (user 2026-10-20: 2a) | `searchParam.link()` now; a store field holding a param reads the URL |
| Failure | Unchanged from PRD-132: a value that fails to parse or validate reads as the default; in an array it is dropped | Throwing |
| Value vs URL | Every write updates the value and every reader at once. Only the history call waits (user 2a) | `bind:` holds the value back (PRD-132) |
| URL throttle | History calls are throttled per page, trailing, 50 ms by default: `throttle: ms` per param, `0` keeps PRD-132's once-per-tick | Once per tick only |
| Typing | Typing through `bind:` waits for typing to stop (`debounce`, 300 ms default, `0` off) before the history call; blur and Enter write at once, as in PRD-132 | Same 50 ms throttle for typing |
| `reload: true` | The loader re-runs when the history call happens, not on each keystroke | Re-run per value change |
| Navigation meanwhile | A `navigate()` (link click) first writes the waiting value into the current page's history entry, with no `reload` run for the page being left, then navigates, so Back returns to the search as typed. Back, Forward and a same-page hash link cannot write the entry they left: Back and Forward drop the waiting call; a hash link keeps the typed value on the new hash URL (user 2026-10-20: a) | Drop the waiting call on any navigation |
| One param's link | `q.href(value)` returns the current path and query with that key set (or removed at its default), hash kept. Reactive: in JSX it updates as the URL does; on the server it reads the request URL | A free function |
| Several params' link | `searchParam.href([q, "shoes"], [page, 1])`: typed tuples, one URL. PM's call on user 3a ("a helper"); groups with short URL keys stay out (user 4a) | An object keyed by URL name (loses the value types) |
| Groups, `urlKeys` | Not in this PRD (user 4a); `batch()` writes several params as one history entry | |
| Arrays | Repeated keys, as shipped (user 5a) | Comma-separated |
| Range inputs | `bind:` on `<input type="range">` writes at once, as a select or checkbox does: nothing is being typed (PM, 2026-10-20) | Debounced as typing |
| Off switch | Parsers and `href` are opt-in exports. `throttle: 0` restores PRD-132's per-tick history writes | |

## Functional requirements

**FR1** `searchParam.int|float|boolean|date|oneOf|json` parse and serialize as the Parser formats row says, type the param (`oneOf` as a literal union, `json` as the schema's output), and work in `searchParam.array`.
**FR2** `json(schema)` validates with any Standard Schema v1 validator; an invalid value reads as the default; an async validator throws at creation naming the param.
**FR3** A write updates every reader at once; history calls are throttled (50 ms default, `throttle` option, `0` per tick); 200 writes in one second make at most 21 history calls.
**FR4** Typing into a bound input updates readers on each keystroke; the history call and any `reload: true` loader run wait for `debounce`; a link navigation first writes the waiting value to the page it leaves; Back and Forward drop it.
**FR5** `q.href(value)` and `searchParam.href(...pairs)` build typed links that leave defaults out, keep other keys and the hash, render on the server from the request URL and update reactively in the browser.
**FR6** The search-params docs page shows how to connect a param to an existing `store()` field.

## Testing

- Core unit tests: each parser's round trip and failures, Standard Schema with a hand-written validator (no new dependency), types under `tsc`, throttle counts with fake timers, debounce with readers updating per keystroke, a dropped call after `navigate()`, `href` on server and client.
- e2e (dev and production): the PRD-132 search box shows results update per keystroke while the URL waits; a slider writing 100 values makes few history entries; a pagination link rendered on the server works with JavaScript disabled.
- Docs: `docs/routing/search-params.mdx` gains Parsers and Links sections; the debounce text is rewritten.

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-20 | `int` with a non-integer write | Rounded with `Math.round` (user: 1a) | Decisions, task 1 |
| 2026-10-20 | Connecting a param to an existing store | Docs recipe now; `searchParam.link()` waits for the groups PRD (user: 2a) | Decisions, task 3 |
| 2026-10-20 | Typing, then a link click within the debounce | The waiting value is written to the page being left, then navigate (user: a) | Decisions "Navigation meanwhile" |
| 2026-10-20 | `batch()` flushes notifications one by one, so a reader of one signal can see another stale | Local reorder in `url.ts` here; `batch()` itself fixed in its own PRD (user: 1a) | PRD-137 |
| 2026-10-20 | A mouse click blurs a `reload: true` box first, so one loader request runs for the page being left | Left as is: one wasted request, correct result (user: 2a) | Solution note |
