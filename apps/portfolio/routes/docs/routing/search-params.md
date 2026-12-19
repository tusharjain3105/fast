---
title: "Search params"
---

# Search params

`searchParam()`: one query-string key as typed, writable state.

## API

```ts
import { searchParam } from "@fast/core";

function searchParam(name: string, options?: SearchParamWriteOptions): SearchParam<string | null>;
function searchParam<T>(name: string, options: { default: T; parse?; serialize? } & SearchParamWriteOptions): SearchParam<T>;
function searchParam<T>(name: string, options: { parse: (raw: string) => T; serialize? } & SearchParamWriteOptions): SearchParam<T | null>;

searchParam.array<T = string>(name: string, options?: {
  default?: readonly T[];
  parse?: (raw: string) => T;
  serialize?: (value: T) => string;
} & SearchParamWriteOptions): SearchParam<readonly T[]>;

// One link setting several params, each value checked against its own param
searchParam.href(...pairs: [SearchParam<T>, T][]): string;

interface SearchParamWriteOptions {
  history?: "replace" | "push";   // default "replace"
  reload?: boolean;               // default false: re-run the route's loader on write
  throttle?: number;              // ms, default 50: at most one history call per window; 0 is once per tick
  debounce?: number;              // ms, default 300: bind: typing holds the history call; 0 is off
}

// The same shape as a state()
interface SearchParam<T> {
  value: T;                       // read tracks, write updates the URL
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
  href(value: T): string;         // the current URL with this key set: a link, not a write
}
```

| Option      | Default         | Effect                                                                                                                                                                                                                                                                                                                            |
| ----------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default`   | none (`null`)   | The value when the key is absent or does not parse. A value equal to it, compared by `serialize`, is removed from the URL. Its type is the param's type.                                                                                                                                                                          |
| `parse`     | inferred        | Query text to value. Inferred for a string, number or boolean `default`; any other type needs it. A value that throws or parses to `NaN` reads as the default. Writing `NaN` removes the key, so it reads as the default too.                                                                                                     |
| `serialize` | `String(value)` | Value to query text.                                                                                                                                                                                                                                                                                                              |
| `history`   | `"replace"`     | `"push"` adds a history entry per write, so Back undoes it.                                                                                                                                                                                                                                                                       |
| `reload`    | `false`         | Re-runs the current route's loader with the new query, once, when the history call is made: not per keystroke or per write.                                                                                                                                                                                                       |
| `throttle`  | `50`            | The value and every reader update at once; the history call (`replaceState`/`pushState`) waits, trailing, so writes in one window make one call. `0` makes it once per tick.                                                                                                                                                      |
| `debounce`  | `300`           | How long the history call waits for typing into a `bind:` text or number input to stop. The value still updates on each keystroke. Blur and Enter write the URL at once. `0` throttles typing as any other write. A range input, a select, a checkbox or a radio is not typing: each change is final, so only `throttle` applies. |

`searchParam.array` reads every value of a repeated key (`?tag=a&tag=b`) and writes one key per item. An empty array removes the key when the default is empty too; when the default is not, `[]` is written as the key with an empty value (`?tag=`), which reads back as `[]`, since an absent key would read as the default. `NaN` items are dropped. A value of an array param is read-only: write a new array.

### Parsers

Built-in `parse`/`serialize` pairs for common types. Spread one into the options, or pass it alone when there is no default. Each works in `searchParam.array` too.

```ts
searchParam("page", { ...searchParam.int, default: 1 }); // number
searchParam("day", searchParam.date); // Date | null
searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" }); // "new" | "top"
searchParam("filter", searchParam.json(filterSchema)); // the schema's output | null
searchParam.array("id", searchParam.int); // readonly number[]
```

| Parser                      | Reads                                                                                                                                | Writes                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `searchParam.int`           | Base-10 integers, leniently: `"+1"` and `"01"` read as `1`, `"-0"` as `0`; `"1.5"`, `"1e3"` and `"0x10"` do not parse                | The canonical form: `1`; a non-integer is rounded (`Math.round`), so `1.5` writes `2`; `Infinity`, or a value past `Number.MAX_SAFE_INTEGER`, removes the key |
| `searchParam.float`         | Finite decimal numbers, exponent allowed: `"Infinity"` does not parse                                                                | `String(value)`; `Infinity` or `-Infinity` removes the key                                                                                                    |
| `searchParam.boolean`       | `"true"` or `"false"`                                                                                                                | `"true"` or `"false"`                                                                                                                                         |
| `searchParam.date`          | `YYYY-MM-DD` as a `Date` at UTC midnight; a day that does not exist (`2026-02-30`) does not parse                                    | The UTC date as `YYYY-MM-DD`; an invalid `Date`, or a year outside 0000-9999, removes the key                                                                 |
| `searchParam.oneOf(values)` | One of `values`, typed as their union                                                                                                | The value                                                                                                                                                     |
| `searchParam.json(schema)`  | `JSON.parse`, then any [Standard Schema](https://standardschema.dev) validator (zod, valibot, arktype); typed as the schema's output | `JSON.stringify(value)`                                                                                                                                       |

A value that does not parse, or that the schema rejects, reads as the default; in an array it is dropped. A schema whose `validate()` returns a Promise cannot be read synchronously: the param throws when it is made, naming the key.

### `href`

`q.href(value)` is the current path and query with the key set to `value`, written exactly as `q.value = value` would write it: the same text, the key in the same place, removed at the default or for a value with no text (`NaN`, an invalid `Date`), the other keys and the hash kept. It is path-relative (`/products?q=hat&page=2`) and never writes the URL. `searchParam.href([q, "hat"], [page, 1])` applies several pairs in order as one link, each value typed by its own param.

A read of `href` is reactive like a read of `.value`: in JSX the link follows the URL as other writes move it. On the server it reads the request's URL, so the link is in the first HTML and works before the script loads, with JavaScript off, and for crawlers. The browser never sends the hash, so a link the server renders has none until the page hydrates.

## Why

The query string is where list state belongs: the search term, the page, the filter, the sort. It survives a reload, it can be bookmarked and shared, and Back walks through it. `url.query` already reads it reactively, on the server per request too. Writing it meant building a URL by hand and calling `navigate()`, which runs a full navigation and re-runs the loader for every keystroke, and every value came back a string.

`searchParam()` keeps the URL as the only store. A write updates every reader of `url.query` and of any `searchParam()` for the same key, and nothing else: no navigation, no loader call, no `url.pending`, no scroll reset, and the page keeps its instance and its local state. The router tells the two apart by remembering the URL a loader page was rendered for, and a `searchParam()` write moves the URL without moving that.

The value moves at once, but the address bar waits. A slider written on every `input` event would otherwise call `replaceState` once a frame, and browsers limit that (Safari throws after 100 calls in 30 seconds). So history calls are throttled per page, 50 ms by default: every write in a window, whichever param made it, becomes one call, and a push anywhere in the window makes it a push. 200 writes in a second make at most 21 calls. Typing waits longer, until it stops, so a search box records the term rather than each letter, while the results on the page still follow every keystroke. A slider is not typing: each position is a value the user chose, so it writes at once and only the throttle applies. Leaving the page by a link before typing stops writes the term first, into the entry being left, so Back finds the search as it was typed. Setting `page` back to 1 while changing the filter is one Back step rather than two. Replace is the default because most of these writes are typing and toggling, and a history entry per keystroke makes Back useless. Pagination is the case for `history: "push"`.

The loader does not re-run by default because a filter the page applies to data it already has does not need the server. When the server should answer for the new query, `reload: true` asks for it.

On the server a `searchParam()` reads the request's URL, so the first HTML is already filtered and paged, and hydration matches it. A write there is ignored with the same `fast dev` warning a `state()` write gets ([server and shared state](/docs/reactivity/server-and-shared-state)): the server answers one URL and never changes it.

## How to use

```tsx
import { searchParam } from "@fast/core";

export default function Products() {
  const q = searchParam("q", { default: "" });
  const page = searchParam("page", { default: 1, history: "push" });

  return (
    <section>
      <input bind:value={q} placeholder="Search" />
      <p>Page {page}</p>
      <button onClick={() => (page.value += 1)}>Next</button>
    </section>
  );
}
```

- Give a search box `default: ""`. Without it the param is `string | null`, and clearing the box writes `?q=` rather than removing the key.
- A `searchParam()` can be made in a component or at module level; two made for the same key read and write the same value.
- Unrelated query keys and the hash are kept, and the written key keeps its position.
- `navigate()` and `url.query` are unchanged. Use `navigate()` to go to another page.
- A history call still waiting for its throttle or debounce is made at once on blur or Enter in a bound input.
- A link or `navigate()` to another URL first writes the waiting call into the entry it leaves, then navigates, so Back returns to the search as typed. A `reload: true` loader does not run for the page being left; Back renders that entry afresh. A write made while a route guard runs lands on the entry being left too, never on the next page's.
- Back and Forward drop a waiting call: the entry they left is no longer the current one, so nothing can write it. That entry keeps the URL it last recorded.
- A same-page hash link (`<a href="#reviews">`) keeps the typed value: the browser adds the hash entry, and the waiting call writes the typed query there. The entry before the hash link keeps the URL it last recorded.
- `bind:value` on `<input type="range">` writes each `input` event as a value, typed by the param (`searchParam.int`, `searchParam.float` or a number `default`), and only the `throttle` holds its history call.
- `reload: true` with `bind:` runs the loader once typing stops, not per keystroke.

### Links

Pagination as links, so the page works before the script loads and with JavaScript off. With the script, a click is a client navigation that runs the loader; without it, the server answers the link's URL:

```tsx
const page = searchParam("page", { ...searchParam.int, default: 1 });

<nav>
  <a href={page.href(Math.max(1, page.value - 1))}>Previous</a>
  <a href={page.href(page.value + 1)}>Next</a>
</nav>;
```

On `/products?q=hat&page=2` these are `/products?q=hat` (page 1 is the default) and `/products?q=hat&page=3`. A link that changes the filter and goes back to the first page:

```tsx
<a href={searchParam.href([status, "closed"], [page, 1])}>Closed</a>
```

### Connect to a store

To keep a field of a `store()` in the URL, make the store from the param and mirror the two both ways. The URL wins on first load, and each side writes the other only when the value differs, so the two never loop. Each `.subscribe()` returns a function that ends it; call both in `onUnmount`, so a component that leaves the page stops writing the URL and the store:

```tsx
function Filters() {
  const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
  const filters = store({ sort: sort.peek() }); // the URL wins on first load
  const stopUrl = sort.subscribe((v) => {
    filters.sort = v;
  });
  const stopStore = compute(() => filters.sort).subscribe((v) => {
    sort.value = v;
  });

  return (
    <section
      onUnmount={() => {
        stopUrl();
        stopStore();
      }}
    >
      <button onClick={() => (filters.sort = "top")}>Top</button>
    </section>
  );
}
```

Make the store from the param, in the component, rather than assigning the field after: on the server a store keeps the value it was made with (a write is ignored, see [server and shared state](/docs/reactivity/server-and-shared-state)), so only a store made from `sort.peek()` renders the request's query. A store made at module level, shared by every request, cannot hold one visitor's query on the server; render from the param there.

## Compared with

|                              | Fast                                                              | Next.js                                | Astro                                 | TanStack Start                                     |
| ---------------------------- | ----------------------------------------------------------------- | -------------------------------------- | ------------------------------------- | -------------------------------------------------- |
| Read a key                   | `searchParam("q").value`, typed by `default`/`parse`              | `useSearchParams().get("q")`, a string | `Astro.url.searchParams`, server only | `Route.useSearch()`, typed by `validateSearch`     |
| Write a key                  | `q.value = "x"`                                                   | Build a URL, `router.replace(url)`     | Build a URL, `location`               | `navigate({ search: (prev) => ({ ...prev, q }) })` |
| Loader on write              | Not run unless `reload: true`                                     | Server components re-render            | Full page load                        | Runs `loaderDeps` that read it                     |
| Defaults left out of the URL | Yes                                                               | By hand                                | By hand                               | With a search middleware                           |
| URL write rate               | Readers at once; history throttled 50 ms, typing debounced 300 ms | By hand                                | By hand                               | By hand                                            |
| On the server                | The request's query                                               | `searchParams` page prop               | `Astro.url`                           | The request's search, validated                    |
| Link to a query              | `page.href(2)`, typed by the param, server-rendered               | `<Link href={{ query }}>`, untyped     | Build a URL by hand                   | `<Link search={...}>`, typed by the route          |

TanStack Start goes further on types: a route declares its whole search schema once, and every link and `navigate()` to that route is checked against it. A Fast `searchParam()` is typed where it is made: `page.href()` links to the page you are on, and a hand-written `href` to another page's query is not checked.

## Examples

A volume slider: each move is a value, written at once and throttled:

```tsx
const volume = searchParam("volume", { ...searchParam.int, default: 50 });

<input type="range" min="0" max="100" bind:value={volume} />;
```

A search box that filters a list already on the page on each keystroke, and records the term in the URL once typing stops:

```tsx
const q = searchParam("q", { default: "" });
const shown = compute(() => items.filter((item) => item.name.includes(q.value)));

<input type="search" bind:value={q} />
<For each={shown}>{(item) => <li>{item.name}</li>}</For>
```

Pagination with Back, reset when the filter changes, as one history step:

```tsx
const page = searchParam("page", { default: 1, history: "push" });
const status = searchParam("status", { default: "open" });

function show(next: string) {
  batch(() => {
    status.value = next;
    page.value = 1;
  });
}
```

A filter the server answers for, on a page with a loader:

```tsx
export async function loader({ query }: LoaderArgs) {
  return { orders: await listOrders({ status: query.status ?? "open" }) };
}

export default function Orders({ data }: PageProps<typeof loader>) {
  const status = searchParam("status", { default: "open", reload: true });
  return (
    <select bind:value={status}>
      <option value="open">Open</option>
      <option value="closed">Closed</option>
    </select>
  );
}
```

Tags as a repeated key, and an enum:

```tsx
const tags = searchParam.array("tag");                       // readonly string[]
const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });

<select multiple bind:value={tags}>…</select>
<button onClick={() => (tags.value = tags.value.filter((t) => t !== "old"))}>Drop old</button>
```

A date, and a hand-written parser for a type the built-ins do not cover:

```tsx
const day = searchParam("day", { ...searchParam.date, default: new Date() });
const color = searchParam("color", {
  default: 0xffffff,
  parse: (raw) => Number.parseInt(raw, 16),
  serialize: (n) => n.toString(16),
});
```
