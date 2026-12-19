---
title: "state"
---

# state

A single reactive value that you replace. Its value is read-only: to change an object, write a new
one, or hold it in a [`store()`](/docs/reactivity/store) and edit it in place.

## API

```ts
function state<T>(initial: T, options?: StateOptions<T>): State<T>;
function state<T>(initial: T, options: StateOptions<T> & { readonly: false }): MutableState<T>;

type StateOptions<T> = {
  readonly?: boolean; // false types .value as mutable
  persist?: Persist<T>; // keep the value across reloads, see Persisting below
};

type Persist<T> =
  | string
  | {
      key: string;
      storage?: "local" | "session" | "cookie"; // default "local"
      version?: number; // default 1
      migrate?: (old: any, fromVersion: number) => T; // upgrades an older version's value
    };

interface State<T> {
  get value(): DeepReadonly<T>; // subscribes
  set value(next: T | DeepReadonly<T>); // notifies
  peek(): DeepReadonly<T>; // get without subscribing
  subscribe(cb: (value: DeepReadonly<T>) => void): () => void; // returns an unsubscribe
}

interface MutableState<T> {
  // state(x, { readonly: false })
  value: T;
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
}
```

Import `state` from `@fast/core` or `@fast/core/client`; the `State`, `MutableState` and
`DeepReadonly` types from either.

`DeepReadonly<T>` makes every member read-only all the way down: arrays become `ReadonlyArray`, a
`Map` or `Set` its read-only view. Functions, `Date`, `RegExp`, `Error`, `Promise` and signals are left
as they are. It is a type only: at runtime `.value` is your object, untouched and never frozen.

| Member          | Behaviour                                                                                                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value` (read)  | Inside a tracked scope, registers the active effect as a dependency. Outside one, a plain read.                                                                                                                       |
| `value` (write) | Notifies every registered effect and external subscriber, unless the new value is `Object.is`-equal to the current one, in which case the write is dropped.                                                           |
| `peek()`        | Reads without registering a dependency. Use in event handlers and effects that must not re-subscribe. Typed read-only like `value`. `snapshot(() => expr)` from `@fast/core` is the general form, for any expression. |
| `subscribe(cb)` | Manual subscription, returns a disposer. In SSR mode this is a no-op, while get and set keep working so data can pass through a server render.                                                                        |

## Why

`state()` is the atom the whole model rests on. Everything else, `compute`, `store`, `query`, `form`, is built from it or behaves like it.

The design decision worth knowing is that it tracks only `.value` itself, with `Object.is` on the reference. Writing a primitive equal to the current one is dropped, which is what you want. Editing inside an object notifies nobody, and writing the same object back is dropped too, so the page would keep showing the old data with no error. That is why the value is typed read-only: the edit is a TypeScript error instead of a silent bug.

```ts
const s = state({ user: { name: "a" }, tags: ["x"] });

s.value.user.name = "b"; // error: read-only
s.value.tags.push("y"); // error: ReadonlyArray has no push

s.value = { ...s.value, user: { ...s.value.user, name: "b" } }; // replace: notifies
s.value = { ...s.value, tags: [...s.value.tags, "y"] };
```

`state()` holds a value you replace; `store()` holds an object you edit in place, tracked per member. Each has its job:

|                  | `state()`                                                    | `store()`                                              |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------ |
| Holds            | Any value: a primitive, an object, an array                  | An object or array                                     |
| Change it by     | Replacing `.value`                                           | Editing members: `s.user.name = "b"`, `s.list.push(x)` |
| Readers notified | Everyone reading `.value`                                    | Only readers of the member that changed                |
| Value type       | `DeepReadonly<T>`                                            | `T`                                                    |
| Pick it for      | Primitives, values from the server, data replaced as a whole | Forms of nested data, lists edited item by item        |

The `.value` property, rather than a getter and setter pair, exists so the compiler can see reads syntactically and so that reading and writing look symmetrical at the call site.

## How to use

```tsx
const count = state(0);

count.value++; // notifies
count.value = 10; // notifies
const now = count.peek(); // does not subscribe
```

Read `.value` inside JSX so the compiler's `compute()` wrapper turns the read into a subscription. Reading it into a local variable above the JSX captures a snapshot and the DOM never updates.

Where you create a state decides how long it lives. Created inside a page component, it is
new on every visit: navigate away and back and it starts from its initial value again, like
`useState` in React. Created at module level, outside the component, it lives for the whole
browser session and keeps its value across navigation:

```tsx
const draft = state(""); // survives leaving the page and coming back

export default function Contact() {
  const sent = state(false); // fresh on every visit
  return <input bind:value={draft} disabled={sent.value} />;
}
```

On the server a `state()` is a constant: it holds its initial value and ignores writes, wherever it
was made, so one visitor's value never reaches another's page. Writes take effect in the browser
(event handlers, `onMount`); `fast dev` warns at each line that writes one on the server. See [server and shared state](/docs/reactivity/server-and-shared-state)
for where each kind of state lives on the server and the safe patterns.

For an object you edit, reach for `store()` instead. `state({ a: 1 })` is legal and typed read-only; change it with `s.value = { ...s.value, a: 2 }`.

A read-only value passed to a function that takes a mutable type is a type error, because a `ReadonlyArray` is not assignable to an array: `sum(s.value)` fails when `sum(list: number[])`. Widen the parameter to `readonly number[]` (it never needed to write), or pass a copy with `[...s.value]`.

The same applies to an annotated `compute()`: `compute<string[]>(() => s.value.tags)` is an error (TS4104). Annotate `compute<readonly string[]>`, or copy with `[...s.value.tags]`.

### Persisting

`persist` keeps a value across reloads. A string is a `localStorage` key; the object form picks the
storage and versions the stored shape:

```ts
// A draft that survives a reload: localStorage, restored right after hydration.
export const draft = state("", { persist: "contact-draft" });

// A theme the server renders: no flash.
export const theme = state<"light" | "dark">("light", {
  persist: { key: "theme", storage: "cookie" },
});
```

| Storage             | Kept                              | Other tabs                             | First paint                                                                                      |
| ------------------- | --------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `"local"` (default) | Until cleared, per browser        | Updated through the `storage` event    | The server renders the initial value; the stored one is applied right after hydration            |
| `"session"`         | Until the tab closes              | Not shared: a tab's session is its own | As `"local"`                                                                                     |
| `"cookie"`          | One year, sent with every request | Updated through a `BroadcastChannel`   | The server reads the request's cookie and renders the stored value; the browser hydrates with it |

- **Restore and save.** The value is restored when the state is made and saved after each write, one
  save per tick however many writes. It is stored as `{ v, data }` JSON under `fast:<key>`, or in the
  cookie `fast-state-<key>`.
- **Choosing the storage.** `"local"` and `"session"` cannot be read by the server, so a value the
  first paint shows (a theme, a locale, a sidebar that is open or closed) renders with its initial
  value and then flips once the page hydrates. That is never a hydration mismatch, since the stored
  value is applied after hydration, but it can be visible. Use `"cookie"` for those: the server
  renders the stored value and nothing flips. Keep `"local"` for everything the first paint does not
  show, and for anything large. A setting applied to `<html>` on every page, cached pages included,
  such as a colour scheme or a font scale, is a [`preference()`](/docs/rendering/preferences): its
  head script applies the cookie before the first paint even where the server rendered for everyone.
- **Cookies.** A cookie is sent with every request to the site and is readable by the page's
  scripts (`Path=/`, `SameSite=Lax`, `Secure` on https, not `HttpOnly`). Keep it small: a value over
  4 KB is not saved, with an error in dev. Never put a secret in persisted state; a session is
  [`@fast/session`](/docs/data/auth-and-session)'s job.
- **Versions.** When the stored shape changes, bump `version` and give `migrate`, which gets the old
  value and the version it was stored with and returns the new one; it runs once and the result is
  saved. A value that is not valid JSON, or an older version with no `migrate`, reads as the initial
  value and is overwritten on the next write.
- **Failures.** A storage that throws (quota full, private mode, blocked) never breaks the page: the
  value keeps working in memory, with one warning in dev.
- **Keys.** Each persisted state needs its own key: two made at different places with the same key
  log an error in dev. The same state made again from one place (a component rendered twice, a module
  reloaded in dev) is fine.
- **Writing before the restore.** The stored value is applied right after hydration, so a write made
  in an `onMount` (which runs during hydration) is replaced by it. Write a tick later
  (`setTimeout`) when the new value should build on the stored one, such as adding to a list.
- **What it costs.** Every page carries a small hook (about 1 KB gzipped). The rest of persist's code
  ships only with an app whose source contains `persist:`: `fast build` adds it to the client entry
  then, and `fast dev` always loads it. A `persist` option the build cannot see (one put together at
  runtime) still works: the code is fetched the first time a state asks for it, the state starts
  from its initial value meanwhile, and a write made before it arrives is kept and saved.
- **On the server** a persisted state is still a constant (writes are ignored), except that cookie
  storage reads each request's own cookie. A cached page (`static`, `isr`, a `ppr` shell) is filled
  once for every visitor, so it renders the initial value and the browser applies the cookie after
  hydration, as for `"local"`. See [server and shared state](/docs/reactivity/server-and-shared-state).

Without `persist` nothing is stored and nothing is read. [`store()`](/docs/reactivity/store) takes the same option
and persists the whole store as one value.

### The off switch

`state(initial, { readonly: false })` types `.value` and `peek()` as plain `T`, as before. Nothing else changes: an edit inside the object still notifies nobody. Use it for a value you never render from, such as a buffer only an event handler reads, or while migrating code. A cast works too.

```ts
const buffer = state<number[]>([], { readonly: false });
buffer.value.push(1); // compiles, notifies nobody
```

Pass the options inline, or mark a variable `as const`. A plain variable widens `readonly` to `boolean` and picks the read-only overload:

```ts
const o = { readonly: false };
state([], o); // State: still read-only
state([], { readonly: false } as const); // MutableState
```

## Compared with

|                              | Fast                     | Next.js (React)                       | Astro                  | TanStack Start        |
| ---------------------------- | ------------------------ | ------------------------------------- | ---------------------- | --------------------- |
| Declaration                  | `state(0)`               | `const [n, setN] = useState(0)`       | Island framework's own | React's own           |
| Read                         | `count.value`            | `n`                                   |                        |                       |
| Write                        | `count.value = 1`        | `setN(1)`                             |                        |                       |
| Effect of a write            | The subscribed DOM nodes | Re-runs the component and its subtree | Re-runs the island     | Re-runs the component |
| Callable outside a component | Yes, anywhere            | No, rules of hooks                    |                        | No                    |
| Untracked read               | `peek()`                 | Ref juggling, or a stale closure      |                        | Same as React         |

The portability point is the practical one. `state()` is a plain function call with no rules about where it may appear, so a signal can live in a module, in a class, or be passed across files. `useState` may only be called at the top level of a component, which is why React needs a separate context and store ecosystem for anything shared.

Astro has no equivalent, by design: state belongs to whichever framework an island is written in, and Astro provides `nanostores` as the recommended way to share it between islands.

## Examples

Counter:

```tsx
function Counter() {
  const count = state(0);
  return <button onClick={() => count.value++}>Clicked {count.value} times</button>;
}
```

Form field with an error message that appears and disappears:

```tsx
const email = state("");
const error = state<string | null>(null);

function validate() {
  error.value = email.peek().includes("@") ? null : "That is not an email address.";
}
```

Module-level state, shared across every component that imports it, which `useState` cannot do:

```ts
// lib/theme.ts
export const theme = state<"light" | "dark">("light");
```

```tsx
import { theme } from "../lib/theme";
<button onClick={() => (theme.value = theme.value === "light" ? "dark" : "light")}>
  {theme.value}
</button>;
```

Manual subscription, for bridging to something outside the DOM:

```ts
const stop = theme.subscribe((next) => analytics.track("theme", next));
```

A theme kept across reloads and tabs, rendered by the server from its cookie, with no read-back code:

```ts
export const theme = state<"light" | "dark">("light", {
  persist: { key: "theme", storage: "cookie" },
});
```
