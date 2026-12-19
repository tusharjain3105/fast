---
title: "The reactivity model"
---

# The reactivity model

Components run once. Reactivity lives in the primitives, not in the component function.

## API

Nothing to import. This page describes the rule every other primitive assumes.

```tsx
function Counter() {
  const count = state(0); // runs once
  console.log("render"); // logs once, ever

  return <p>Count: {count.value}</p>; // this text node updates forever
}
```

## Why

Two families of solution exist for "the screen should follow the data".

Re-render frameworks call your component again on every change and diff the result against the previous one. The component is the unit of update, so the framework has to work out what actually changed, and you have to work out what must not run again. That is where `useMemo`, `useCallback`, dependency arrays and the rules of hooks come from. They are not features; they are the tax on re-running your code.

Fine-grained frameworks make the individual value the unit of update. Reading `count.value` inside a JSX expression subscribes that one text node to that one signal. When the signal changes, that text node is written to. Nothing else runs.

Fast takes the second path, and takes it strictly: your component body executes exactly once per mount. There is no dependency array in the framework, because there is nothing to re-run.

The cost is that you must not destructure reactive values. `const { value } = count` reads once and captures a number, and the subscription never happens. This is the single sharpest edge in the model, and it is the direct price of not having a virtual DOM.

## How to use

Read `.value` inside the JSX, not above it.

```tsx
// Wrong: reads once during the single execution, never updates
const n = count.value;
return <p>Count: {n}</p>;

// Right: the read happens inside the expression the compiler wraps
return <p>Count: {count.value}</p>;
```

The compiler wraps a JSX expression that reads a signal in `compute()`, which is what turns the read into a subscription. That wrapping is why the right-hand version works and the left-hand one does not: the read has to happen inside the tracked scope, and the JSX expression is the tracked scope. What counts as reading a signal, and the two shapes the compiler cannot see, are in [the compiler reference](/docs/tooling/cli-and-compiler).

Outside JSX, do the wrapping yourself:

```tsx
const doubled = compute(() => count.value * 2);
```

Use `peek()` when you want the current value without subscribing, for example inside an event handler that should not become a dependency.

```tsx
function submit() {
  send(draft.peek()); // reading, not subscribing
}
```

`snapshot(fn)` is the general form: it runs `fn` with tracking off and returns its value, so any expression, a store member chain included, is read without subscribing. Nested tracking inside it still works, and the previous tracking scope is restored afterwards, also when `fn` throws.

```tsx
const total = compute(() => price.value * snapshot(() => cart.quantity)); // tracks price only
const before = snapshot(() => authStore.preset.link); // a const that stays a snapshot
```

## Compared with

|                      | Fast                            | Next.js (React)                        | Astro                               | TanStack Start        |
| -------------------- | ------------------------------- | -------------------------------------- | ----------------------------------- | --------------------- |
| Unit of update       | One DOM node                    | One component subtree                  | One island, or the whole page       | One component subtree |
| Component executions | Once per mount                  | Once per state change                  | Once per island hydration           | Once per state change |
| Virtual DOM          | None                            | Yes                                    | Depends on the island framework     | Yes                   |
| Memoisation API      | None needed                     | `useMemo`, `useCallback`, `React.memo` | Island framework's own              | React's own           |
| Sharp edge           | Destructuring breaks reactivity | Stale closures and dependency arrays   | Islands cannot share state directly | Same as React         |

Astro is the interesting comparison because it answers a different question. Astro's default is zero JavaScript and a full page load, and interactivity is opted into per island. Fast's default is a hydrated page with fine-grained updates throughout. Astro wins on a marketing site where most of the page is inert; Fast wins where most of the page is live.

Solid.js is the closest thing to Fast's model in the wider ecosystem, and if you know Solid's signals, `state()` will feel familiar. The difference is that Fast ships the server half in the same box.

## Examples

Independent updates. Two signals in one component, and changing one does not touch the other:

```tsx
function Profile() {
  const name = state("Ada");
  const age = state(36);

  return (
    <div>
      <p>{name.value}</p> {/* only this node writes when name changes */}
      <p>{age.value}</p> {/* untouched */}
      <button onClick={() => age.value++}>Birthday</button>
    </div>
  );
}
```

Derived values, computed lazily and cached:

```tsx
function Cart() {
  const items = store<{ price: number }[]>([]);
  const total = compute(() => items.reduce((sum, i) => sum + i.price, 0));

  return <p>Total: {total.value}</p>;
}
```

A list where adding one row writes one row, rather than diffing the list:

```tsx
<For each={items}>{(item) => <Row item={item} />}</For>
```
