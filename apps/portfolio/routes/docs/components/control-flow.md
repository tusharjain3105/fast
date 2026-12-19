---
title: "Control flow"
---

# Control flow

`Show`, `For`, `Switch` and `Match`: conditionals and lists that update without re-running the component.

## API

```tsx
interface ShowProps {
  when: unknown; // any value, judged by truthiness; a signal, compute() or getter is tracked
  fallback?: Node | (() => Node);
  children?: Node | Node[] | (() => Node | Node[]);
}

interface ForProps<T> {
  each: Reactive<T[]> | T[];
  children: (item: T, index: number) => Node; // a render function, not markup
}

interface SwitchProps<T> {
  on?: Reactive<T> | T;
  children?: Node | Node[];
} // expects Match children
type MatchProps<T> = { children?: Node | (() => Node) } & (
  | { when: unknown } // the condition form, as Show's when
  | { is: T | readonly T[] } // the value form, with Switch on
  | { default: true } // the catch-all, on its own
);

function conditional(
  condition: Reactive<unknown> | boolean,
  renderThen: () => Node | null,
  renderElse?: () => Node | null,
): Node;
```

Import from `@fast/core` or `@fast/core/client`.

| Component                | Behaviour                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Show`                   | Renders children when `when` is truthy, `fallback` otherwise. Branches are thunks, so the inactive branch is not built.             |
| `For`                    | Keyed list. Reuses the DOM node for an item whose `key` is unchanged.                                                               |
| `Switch` / `Match`       | First truthy `Match` wins. Everything after it is skipped.                                                                          |
| `Switch on` / `Match is` | Compares one value against many cases with `Object.is`. `is` takes an array to match any element. `Match default` is the catch-all. |
| `conditional`            | The function form the compiler emits for a ternary in JSX. Rarely written by hand.                                                  |

`For` reads `key` from each rendered element. Keys are stringified before comparison, so a server-rendered key of `"7"` matches a client-derived `7`. A reactive key such as `key={item.id}` is unwrapped from its `compute()` wrapper first.

## Why

A plain `&&` or `.map()` in JSX works in a re-render framework because the whole expression is re-evaluated on every render. Fast's components run once, so there is no second evaluation, and `{cond && <A />}` would evaluate `cond` a single time and freeze.

`Show` and `For` exist to be the reactive scope that the component itself is not. They subscribe to their `when` or `each`, and when it changes they do the minimum DOM work: swap a branch, or insert one row.

Children are passed as thunks rather than as built nodes, and that detail carries real weight. It means the inactive branch of a `Show` is never constructed, so a `fallback` containing an expensive subtree costs nothing while the condition is true. It is also what makes hydration work: the branch can be rebuilt lazily as real DOM once the client takes over, rather than being materialised during the server render and then discarded.

`For` is keyed rather than index-based because index-based reconciliation moves the wrong nodes when a list is reordered or an item is removed from the middle, and that shows up as focus jumping out of an input or a video restarting.

## How to use

```tsx
<Show when={user.value !== null} fallback={<SignInPrompt />}>
  <Dashboard />
</Show>

<Show when={errors.email}>
  <p class="error">{errors.email}</p>
</Show>
```

`when` takes any value and is judged by truthiness: a non-empty string or a non-zero number shows the children; `""`, `0`, `null`, `undefined` and `false` show the fallback. Write the expression itself. Inside JSX the compiler wraps an expression that reads a signal or store in `compute()`, so `when={errors.email}` follows the store as it changes.

A function passed as `when` is a getter: `when={() => form.errors.email}` is read inside a `compute()`, so it is tracked the same way, and its result is judged by truthiness, never the function itself. Use it when the compiler cannot see the read, for example on an object that came in through props.

Outside JSX nothing wraps the expression, so pass a signal, a `compute()` or a getter:

```ts
Show({ when: compute(() => user.value !== null), children: () => Dashboard() });
```

A plain value (`when={true}`, or `when={user.value !== null}` built outside JSX) is read once and stays fixed, which is occasionally what you want and is usually a bug.

```tsx
<For each={riffs}>{(riff) => <RiffCard key={riff.id} riff={riff} />}</For>
```

Always give the rendered element a `key`. Without one, `For` matches rows by index, so the row at each position keeps the content it first rendered: reordering, inserting, removing or replacing items leaves rows showing the wrong item. Pass a `key` whenever items can be reordered, inserted, removed or replaced.

Neither a keyed nor an unkeyed `For` re-renders a row whose item changed in place. If `{ id: 1, title: "old" }` is replaced by `{ id: 1, title: "new" }`, the row keyed `1` still shows "old". Read the changing fields reactively inside the row (for example from a `store`), or give the changed item a new key.

```tsx
<Switch>
  <Match when={status.value === "loading"}>
    <Spinner />
  </Match>
  <Match when={status.value === "error"}>
    <ErrorNotice />
  </Match>
  <Match when={true}>
    <Results />
  </Match>
</Switch>
```

`Switch` has no `fallback` prop. A final `Match when={true}` is the default case, or use `Match default` in the value form below.

### Switching on one value

When every case compares the same value, name it once with `on` and list the values with `is`:

```tsx
<Switch on={status}>
  <Match is="loading">
    <Spinner />
  </Match>
  <Match is={["error", "timeout"]}>
    <ErrorNotice />
  </Match>
  <Match default>
    <Results />
  </Match>
</Switch>
```

- `on` takes the signal itself or `status.value`. The compiler wraps it like `when`, so the `Switch` swaps the case when it changes.
- `is` values are plain and are not tracked. Comparison is `Object.is`: `NaN` matches `NaN`, and `1` does not match `"1"`.
- `is` accepts an array and matches when any element is equal. An empty array never matches.
- `Match default` renders when no other case matches, wherever it is written: it is always evaluated last. A `Switch` takes one `default`.
- The first matching case wins, as in the `when` form. The `when` form is unchanged and keeps working.

- `on` compares by identity, so an array-valued `on` matches only by wrapping it in a list: `is={[arr]}`. `is={arr}` would be read as a list of values.

A `Switch` uses one form. Mixing `on`/`is` with `when` in the same `Switch`, putting `is` and `when` on one `Match`, adding `is` or `when` to a `Match default`, or writing two `default` cases throws in development with the file and line. In a production build the `Switch` takes the first form it sees and the first `default`, skips cases of the other form, and reads a `Match default` with `is` or `when` as a plain default. `is` is typed against `on` when the type is given: `<Match<Status> is="idle">` is an error if `"idle"` is not a `Status`.

### What removing a branch, row or case cleans up

Each `Show` branch (and its `fallback`), each `Switch` case, each `For` row and each `conditional()` branch is a part of the page with its own cleanup. When it goes (the condition flips, the case changes, the row's item leaves the list) Fast disposes what the components inside it made while they rendered:

- every `query()`: re-runs stop and the request in flight is aborted;
- every `socket()`, `channel()` and `live()`: closed, with any pending reconnect cancelled;
- every `compute()`, reactive prop, reactive text and `bind:`, and whatever an `onMount` handler made: removed from the signals it read, so it never runs again;
- whatever nested branches and rows made, innermost first.

`onUnmount` handlers run for the removed elements as before. Signals, stores and queries made outside every component (at module level) are untouched, even when a removed branch read them. Content the server rendered and the browser hydrated is cleaned up the same way, including a server row the browser rebuilds because it showed another item. An `Outlet` page, a layout and a `<Lazy>` follow the same rule, and `Portal` content goes with the part that holds the `Portal`.

```tsx
<Show when={open}>
  <Comments postId={id} /> {/* its query() and channel() stop when the Show closes */}
</Show>
```

Cleanup and lifecycle follow Fast's own insertion points (`mountApp`, hydration, `Outlet`, `Show`, `Switch`, `For`). A `Show` you append by hand, `container.appendChild(Show(...))`, does not fire `onMount` for its first branch, because nothing that knows about the document inserted it; render it from a component instead. Removing such nodes by hand (`container.remove()`) disposes nothing either: the part goes when Fast removes it.

## Compared with

|                           | Fast                                                   | Next.js (React)                          | Astro                                     | TanStack Start        |
| ------------------------- | ------------------------------------------------------ | ---------------------------------------- | ----------------------------------------- | --------------------- |
| Conditional               | `<Show when={...}>`                                    | `{cond && <A />}`                        | `{cond && <A />}` in JSX, or `<Fragment>` | Same as React         |
| List                      | `<For each={...}>`                                     | `items.map(...)` with a `key` prop       | `items.map(...)`                          | Same as React         |
| Why a component is needed | Components run once, so plain JS would not re-evaluate | Nothing needed, the whole render re-runs | Nothing needed, it is a template          | Nothing needed        |
| Reconciliation            | Keyed, node reuse by key                               | Virtual DOM diff, keyed                  | Static, no reconciliation                 | Virtual DOM diff      |
| Inactive branch cost      | Not built                                              | Built, then discarded by the diff        | Not built                                 | Built, then discarded |

This is the clearest place where fine-grained reactivity costs you ergonomics. React's `{cond && <A />}` is less to type and needs no import, and it works because React is willing to re-run your component. Fast asks for a component in exchange for never re-running anything.

Solid.js has the identical trade and the identical `Show`/`For`/`Switch` API, so the pattern is familiar to anyone coming from there. Vue's `v-if` and `v-for` are the same idea expressed as directives.

Astro is again a different question: control flow in a `.astro` template runs once on the server and the output is static, so there is no reactive version to need.

## Examples

Loading, error and success in one place:

```tsx
<Switch>
  <Match when={feed.loading}>
    <FeedSkeleton />
  </Match>
  <Match when={compute(() => feed.error.value !== null)}>
    <p className="notice notice-error">{compute(() => feed.error.value?.message ?? "")}</p>
  </Match>
  <Match when={true}>
    <For each={compute(() => feed.data.value ?? [])}>
      {(riff) => <RiffCard key={riff.id} riff={riff} />}
    </For>
  </Match>
</Switch>
```

The same loading, error and success switch on a single status value:

```tsx
<Switch on={status}>
  <Match is="loading">
    <FeedSkeleton />
  </Match>
  <Match is={["error", "timeout"]}>
    <p className="notice notice-error">Could not load.</p>
  </Match>
  <Match default>
    <FeedList />
  </Match>
</Switch>
```

An empty state, using `Show` with the list length:

```tsx
<Show when={compute(() => riffs.length > 0)} fallback={<p>No riffs yet.</p>}>
  <For each={riffs}>{(r) => <RiffCard key={r.id} riff={r} />}</For>
</Show>
```

Nested lists, where the inner `For` reuses nodes independently of the outer one:

```tsx
<For each={threads}>
  {(thread) => (
    <section key={thread.id}>
      <h2>{thread.title}</h2>
      <For each={thread.replies}>{(r) => <Reply key={r.id} reply={r} />}</For>
    </section>
  )}
</For>
```

The index argument, for display only:

```tsx
<For each={options}>
  {(option, i) => (
    <li key={option.id}>
      {i + 1}. {option.label}
    </li>
  )}
</For>
```

Note that `i` is the position at render time. If the list is reordered, the reused node keeps its original index, so do not rely on it for anything but display.
