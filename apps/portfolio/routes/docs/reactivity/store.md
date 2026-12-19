---
title: "store"
---

# store

A deeply reactive object, tracked per property.

## API

```ts
function store<T extends object>(initial: T, options?: StoreOptions<T>): T;

type StoreOptions<T> = { shallow?: boolean; persist?: Persist<T> };
```

Import from `@fast/core` or `@fast/core/client`.

Returns a Proxy of the same shape as `initial`. There is no `.value`: you read and write properties directly.

| Option    | Default | Behaviour                                                                                                                                       |
| --------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `shallow` | `false` | When `true`, nested plain objects and arrays are not proxied, so only top-level properties are reactive                                         |
| `persist` | none    | Keeps the whole store across reloads as one value: a `localStorage` key, or `{ key, storage, version, migrate }`. See [Persisting](#persisting) |

| Behaviour   | Detail                                                                         |
| ----------- | ------------------------------------------------------------------------------ |
| Granularity | One subscriber set per property path, keyed as `"address.city"`                |
| Depth       | Nested plain objects and arrays are recursively proxied by default             |
| Identity    | A WeakMap caches raw object to Proxy, so `user.address === user.address` holds |
| Arrays      | Index writes, `push`, `splice` and friends all notify                          |

## Why

`state()` is one cell. Most application data is a record with a dozen fields, and putting it in a single cell means every field's readers wake up when any field changes.

`store()` tracks per property path instead. A node that reads `user.first` subscribes to `user.first`, so writing `user.last` does not touch it. That is the difference between a form re-validating one field and re-validating all of them.

Deep by default is the right trade for application data, where the thing you want to update is usually two levels down. `{ shallow: true }` exists for the case where the nested object is large, replaced wholesale rather than mutated, and the per-property bookkeeping is not paying for itself.

Property paths as the subscription key also make batching work: the notifier function for a path is stable and cached, so writing the same property three times inside a `batch()` collapses to one notification.

## How to use

```tsx
const user = store({ first: "Ada", last: "Lovelace", address: { city: "London" } });

user.first = "Grace"; // notifies readers of user.first only
user.address.city = "Boston"; // notifies readers of user.address.city only
```

Mutate in place. Replacing the whole object drops the Proxy and with it every subscription:

```tsx
// Wrong: user is now a plain object, and nothing is reactive any more
user = { first: "Grace", last: "Hopper" };

// Right
batch(() => {
  user.first = "Grace";
  user.last = "Hopper";
});
```

Class instances, `Map`, `Set` and `Date` are not proxied. Store plain objects and arrays, and keep the exotic types behind a `state()` holding an immutable value.

On the server a store is a constant: member writes, nested writes and array mutations (`push`, `splice`, `delete`) are ignored and it keeps its initial value, so one visitor's value never reaches another's page. Writes take effect in the browser; `fast dev` warns at each line that writes one on the server, naming the member. A `Map`, `Set`, `Date` or class instance held in a store is not proxied, so its own mutators (`map.set`, `date.setTime`) are not covered and do change it on the server: keep server-shared data of that kind in plain JavaScript or an external store, as [server and shared state](/docs/reactivity/server-and-shared-state) describes. See [server and shared state](/docs/reactivity/server-and-shared-state).

### Persisting

`persist` works as it does on [`state()`](/docs/reactivity/state#persisting), with the whole store kept as one
JSON value. A write to any member, nested ones and array mutations included, schedules one save per
tick:

```ts
// A draft that survives reloads.
export const draft = store({ title: "", body: "" }, { persist: "post-draft" });

// The shape changed in version 2.
export const prefs = store(
  { density: "comfortable" as "comfortable" | "compact" },
  {
    persist: {
      key: "prefs",
      version: 2,
      migrate: (old, from) =>
        from === 1 ? { density: old.compact ? "compact" : "comfortable" } : old,
    },
  },
);
```

A restored value, or another tab's write, replaces the store's members one by one, so only readers of
the members that changed update. A stored value that is not an object of the same kind (an array for
an array store) reads as the initial value. Persisting only some members is not supported: keep the
others in a second store.

### Aliases

A component runs once, yet a `const` taken from a store in its body stays reactive. The compiler reads it as an alias: every later use of the name compiles to the member chain it was taken from, so markup updates and a handler sees the current value.

```tsx
import { authStore } from "../stores/auth.store";

export default function Nav() {
  const link = authStore.preset.link; // alias of authStore.preset.link
  const { label } = authStore.preset; // alias of authStore.preset.label
  return (
    <a href={link} onClick={() => track(link)}>
      {label}
    </a>
  );
}
```

| Aliased                                                                                                                                      | Not aliased (a one-time snapshot)                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| A `const` directly in a component body (a capitalised function, or the default export, that returns markup)                                  | `snapshot(() => ...)`, module-level consts, `let`, consts inside handlers or helpers   |
| A member chain on a store, an imported value, or `state().value` / `compute().value`: `a.b.c`, `a?.b`, `a.b[0]`, `a.b[k]` with `k` a `const` | Calls, arithmetic, templates, a dynamic `[key]`, a bare store or signal (already live) |
| Object destructuring of such a chain or of a store: `const { a, b: { c } } = s`                                                              | A pattern with a default, a rest element, or an array pattern                          |
| An alias of an alias: `const p = s.preset; const link = p.link`                                                                              |                                                                                        |

To keep the value from the moment the component ran, wrap the read in `snapshot()` from `@fast/core`. It runs the function with tracking off and returns its value, and the compiler never aliases it. A `let` also stays a snapshot. `snapshot(fn)` is the general form of `.peek()` on a `state()` or `compute()`:

```tsx
const before = snapshot(() => authStore.preset.link); // snapshot
let label = authStore.preset.label; // snapshot
const was = count.peek(); // snapshot, same idea
```

A component here is a capitalised top-level function, or the default export, that returns markup (directly, or through `?:`, `&&` or `as`). Route handler exports (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, `loader`, `middleware`, `socket`) never are. Not aliased either: a wrapped component (`memo(function P() {})`, `defineComponent(...)`), one that builds its markup only with `h()`, and a chain with a call in it (`ui.make().link`).

A name shadowed by a parameter or an inner declaration of the same name is left alone there. If the chain's root or a `[key]` is shadowed at any read, the const is a snapshot everywhere, never live in one place and frozen in another. A read placed before the declaration is not a temporal-dead-zone error any more: it reads the chain. A called alias, `run()`, is called as `s.run()`, so `this` is its owner. Reads past an optional link join the chain: with `const p = s?.preset`, `p.link` reads `s?.preset.link`.

## Compared with

|                       | Fast              | Next.js (React)                                      | Astro             | TanStack Start                  |
| --------------------- | ----------------- | ---------------------------------------------------- | ----------------- | ------------------------------- |
| Declaration           | `store({ a: 1 })` | `useState({ a: 1 })` plus a setter, or Zustand/Redux | `nanostores`      | React's own, or a store library |
| Update                | `s.a = 2`         | `setState(p => ({ ...p, a: 2 }))`                    | `$store.set(...)` | Same as React                   |
| Granularity           | Per property path | Per store, then per component                        | Per atom          | Per store                       |
| Immutability required | No                | Yes, spread every level                              | Depends           | Yes                             |
| Nested update         | `s.a.b.c = 1`     | Spread three levels, or Immer                        |                   | Spread, or Immer                |

The nested update is where the models diverge most visibly. React's immutable model makes you rebuild the path to the value you changed, which is why Immer exists and why so many React codebases have it. Fast's Proxy sees the write directly, so `s.a.b.c = 1` is both the update and the notification.

The cost of the Proxy model is the one above: you cannot reassign the store itself, only its contents. React's model has no equivalent trap.

## Examples

A form model where each field updates independently:

```tsx
const draft = store({ handle: "", email: "", bio: "" });

<input bind:value={draft.handle} />
<input bind:value={draft.email} />
```

Typing in `handle` writes one text node. The `email` input is not touched. A store member is usually a plain string by the time it reaches the element, so for `bind:value={draft.handle}` the compiler passes a small box whose getter reads `draft.handle` and whose setter writes it. `bind:checked={todo.done}` works the same way on a `<For>` item. Plain `value={draft.handle}` is one way.

A reactive list:

```tsx
const riffs = store<Riff[]>([]);

riffs.push(newRiff); // notifies
riffs[0].reactions.like += 1; // notifies readers of that path only

<For each={riffs}>{(riff) => <RiffCard riff={riff} />}</For>;
```

Shallow, for a large payload that is swapped rather than edited:

```tsx
const page = store({ meta: { title: "" }, rows: bigArray }, { shallow: true });
page.rows = nextBigArray; // one notification, no per-row proxying
```
