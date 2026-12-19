---
title: "compute"
---

# compute

A lazy, memoised derived value.

## API

```ts
function compute<T>(getter: () => T): Computed<T>;

interface Computed<T> {
  readonly value: T;
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
}
```

Import from `@fast/core` or `@fast/core/client`.

| Property             | Behaviour                                                                   |
| -------------------- | --------------------------------------------------------------------------- |
| Laziness             | The getter does not run until `.value` is first read.                       |
| Memoisation          | The result is cached and recomputed only when a tracked dependency changes. |
| Dependency tracking  | Reads of `state()` and `store()` inside the getter register automatically.  |
| Dynamic dependencies | Conditional reads work. Dependencies are re-collected on every evaluation.  |
| Write                | None. `value` is read-only.                                                 |

## Why

Two problems, one primitive.

The first is redundant work. Without memoisation, a value derived from a signal is recomputed by every node that reads it. `compute()` computes once per change and hands the cached result to every reader.

The second is correctness under changing dependencies. If a getter reads `a.value` when a flag is true and `b.value` when it is false, the dependency set changes at runtime. Fast handles this with generation ids: each evaluation increments an internal `_evalId`, and invalidation closures left over from a previous evaluation check the id before firing. A stale closure from the branch you are no longer in becomes a no-op rather than a spurious recomputation. That is why you never unsubscribe manually and never declare a dependency array.

This is also the primitive the compiler uses. Every JSX expression is wrapped in `compute()`, which is the mechanism that makes `{count.value}` in a template subscribe rather than snapshot.

## How to use

```tsx
const first = state("Ada");
const last = state("Lovelace");
const full = compute(() => `${first.value} ${last.value}`);

<p>{full.value}</p>;
```

Use `compute()` when a value is derived and read more than once, or when it is expensive. For a value derived and read exactly once inside JSX, the compiler already wraps the expression, so wrapping it again buys nothing.

Keep getters pure. The getter runs on read and on invalidation, at times you do not control, so side effects inside one are a source of surprise.

On the server a `compute()` does not track its reads, and it keeps no value across requests: it is evaluated at most once per request, on its first read in that request. A module-level `compute(() => url.pathname ...)` is therefore right for every request, concurrent ones included, and the browser evaluates its own over the same initial state. See [server and shared state](/docs/reactivity/server-and-shared-state).

## Compared with

|                              | Fast                         | Next.js (React)              | Astro                  | TanStack Start   |
| ---------------------------- | ---------------------------- | ---------------------------- | ---------------------- | ---------------- |
| Declaration                  | `compute(() => a.value * 2)` | `useMemo(() => a * 2, [a])`  | Island framework's own | React's own      |
| Dependencies                 | Collected automatically      | Declared by hand in an array |                        | Declared by hand |
| Wrong dependency array       | Not possible                 | The classic React bug        |                        | Same             |
| Evaluation                   | Lazy, on first read          | Eager, during render         |                        | Eager            |
| Callable outside a component | Yes                          | No                           |                        | No               |

The dependency array is the whole comparison. React cannot see which values your callback reads, so you tell it, and the lint rule exists because people get it wrong. Fast sees the reads because reading is a function call on a tracked object, so there is nothing to declare and nothing to get wrong.

Laziness is the second difference. `useMemo` runs during render whether or not anything reads the result. A `compute()` that nothing reads never runs its getter at all.

## Examples

Derived totals:

```tsx
const items = store<{ price: number; qty: number }[]>([]);
const subtotal = compute(() => items.reduce((s, i) => s + i.price * i.qty, 0));
const tax = compute(() => subtotal.value * 0.2);
const total = compute(() => subtotal.value + tax.value);
```

`tax` and `total` chain off `subtotal`, and adding an item recomputes each once, in order.

Conditional dependencies, which need no special handling:

```tsx
const useMetric = state(true);
const label = compute(() => (useMetric.value ? `${celsius.value}C` : `${fahrenheit.value}F`));
```

While `useMetric` is true, changing `fahrenheit` does not invalidate `label`.

Guarding an expensive filter:

```tsx
const query = state("");
const matches = compute(() =>
  query.value === "" ? riffs : riffs.filter((r) => r.body.includes(query.value)),
);
```
