# PRD-135 solution note

## What shipped

- **Built-in parsers** (`packages/core/src/router/search-param.ts`): `searchParam.int`, `.float`, `.boolean`, `.date`, `.oneOf(values)`, `.json(schema)`, each a `{ parse, serialize }` pair spread into the options and usable in `searchParam.array`. New type `SearchParamParser<T>`. `json` takes any Standard Schema v1 validator, reusing core's local type in `socket/standard-schema.ts`.
- **Value at once, URL throttled** (`packages/core/src/router/url.ts`): every write updates the url store and every reader immediately; one waiting history call per page flushes at the earliest due time: 50 ms trailing throttle (`throttle`, `0` per tick), or typing's `debounce` (300 ms, reset per keystroke). A push anywhere in the window makes it a push. `reload: true` moves the route key at the flush, so the loader runs once. Blur and Enter flush at once.
- **Navigation**: `navigate()` first writes the waiting value into the entry being left (no reload for that page), so Back returns to the typed search. Back and Forward drop it. A same-page hash link keeps the typed query on the new hash URL. Each waiting call remembers its history entry and is skipped if history moved elsewhere.
- **Range inputs**: `bind:value` on `<input type="range">` writes numbers at once (`packages/core/src/dom/binding.ts`).
- **Links**: `q.href(value)` and `searchParam.href([q, v], ...)`, built from the same codec and `hrefWith` as writes; path-relative; reactive; server-rendered from the request URL. New type `SearchParamHrefPair<T>`. The compiler (`packages/compiler/src/index.ts`) leaves `q.href(...)` calls on a `searchParam()` binding unwrapped and leaves params in `searchParam.href` pairs unwrapped; a bare `{q.href}` still reads `q.value.href`.
- **Docs** (`docs/routing/search-params.mdx`): Parsers, `href`, Links, Connect to a store, throttle and debounce text, slider example.
- **e2e** (dev and prod): per-keystroke readers while the URL waits, a 100-write slider making at most 20 history calls, pagination links with JavaScript off, type then click a link then Back restores the query, hash link, slider via `bind:value`.

## Decided

- `int` reads `"+1"`, `"01"`, `"-0"` leniently and writes the canonical form; non-integer writes round. Non-finite and unsafe-integer writes, invalid dates and years outside 0000-9999 remove the key (dropped in arrays), like `NaN`, via a private `UNWRITABLE` marker only the built-in serializers throw (implementer, reviewed).
- An async validator is detected by calling `validate(undefined)` once at creation; a synchronous throw there is ignored (implementer, reviewed).
- The store recipe creates the store from the param (`store({ sort: sort.peek() })`) rather than writing into it, since a store ignores writes on the server; both subscriptions end in an `onUnmount` prop (implementer, 2026-10-20).
- A server-rendered link has no hash (browsers never send it); after hydration the link picks it up, with no hydration warning.
- Unmounting a bound input no longer cancels its history call: the value is already written (replaces PRD-132's cancel on unmount).
- A waiting `history: "push"` becomes a replace on a hash link's entry, so the click makes one entry, not two.
- Left as is (user, 2026-10-20): a mouse click blurs a `reload: true` box first, which runs one loader request for the page being left.

## What running it found

- **A shipped bug on `main`**: after any `searchParam()` write, a link to another page could render blank. `batch()` flushes notifications one at a time, so a route-key reader saw a stale `url.pathname`. Fixed locally by setting `href` before the route key in `navigate()`, popstate and shallow writes; `batch()` itself is PRD-137.
- A real mouse click already flushed through blur; the e2e uses a dispatched click (focus kept) to prove the navigation flush, plus a real-click test.
- Two implementer runs were cut by network errors (ENOTFOUND) and resumed with no lost work.
- `packages/example` does not exist; no demos.

## Counts (PM rerun on 4887813)

- `bun run test`: 3798 pass, 15 skip, 0 fail.
- `bun run check`: clean.
- `bun run test:e2e`: dev 212, blog starter 22, production 75, start 32, all passed.
