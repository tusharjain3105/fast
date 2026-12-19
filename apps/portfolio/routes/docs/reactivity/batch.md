---
title: "batch"
---

# batch

Defer notifications until a group of writes finishes.

## API

```ts
function batch(fn: () => void): void;
```

Import from `@fast/core` or `@fast/core/client`.

| Behaviour           | Detail                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deferral            | Notifications produced inside `fn` are queued rather than delivered                                                                                          |
| Flush               | The queue drains when the outermost `batch()` returns                                                                                                        |
| Deduplication       | Notifiers are stable per signal and per store path, so writing the same value five times notifies once                                                       |
| Nesting             | Nested `batch()` calls are safe. Only the outermost one flushes                                                                                              |
| Writes during flush | The queue is snapshotted and cleared before flushing, so a write triggered by a subscriber is handled correctly rather than mutating the list being iterated |
| Return value        | None. `batch()` does not forward `fn`'s return                                                                                                               |

## Why

Fine-grained updates are synchronous by default, which is the behaviour you want almost always: write a value, the DOM has changed by the next line. The exception is a group of writes that are only meaningful together.

Without batching, setting three fields of a record runs the dependent effects three times, and readers observe two intermediate states that never should have existed. If a `compute()` reads two of those fields, it recomputes twice and the first result is nonsense.

`batch()` collapses that to one notification per distinct signal, delivered once the group is complete. Deduplication is why the notifier functions are cached per path rather than created per write; identity is what lets the queue be a Set.

## How to use

```tsx
batch(() => {
  user.first = "Grace";
  user.last = "Hopper";
  user.address.city = "Boston";
});
```

Three writes, three notifications, delivered together after the callback returns.

Reach for it when a group of writes represents one logical change, when a loop writes to the same signal repeatedly, or when an intermediate state would be invalid. Do not wrap every write out of habit: a single write is already one notification, and the wrapper only adds a function call.

`batch()` is synchronous and does not await. Writes inside an `async` callback after an `await` land outside the batch:

```ts
// The second write is not batched
batch(async () => {
  a.value = 1;
  await something();
  b.value = 2;
});
```

## Compared with

|                 | Fast                                    | Next.js (React)                             | Astro                  | TanStack Start       |
| --------------- | --------------------------------------- | ------------------------------------------- | ---------------------- | -------------------- |
| Default         | Synchronous, one notification per write | Automatic batching within a render pass     | Island framework's own | React's own          |
| Manual control  | `batch(fn)`                             | Rarely needed, `flushSync` for the opposite |                        | Same as React        |
| What is batched | Signal notifications                    | Component re-renders                        |                        | Component re-renders |

React 18 and later batch automatically everywhere, including in timeouts and promises, so React users rarely think about this. The reason Fast needs an explicit call is the same reason it does not need `useMemo`: updates are synchronous and precise by default, so the framework does not get a natural batching boundary the way a render pass provides one. Explicit batching is the cost of synchronous precision.

React's `flushSync` is the mirror image of `batch()`: it exists to escape automatic batching, where `batch()` exists to opt into it.

## Examples

Applying a server response to a store:

```ts
batch(() => {
  Object.assign(profile, response.user);
  ui.saving = false;
  ui.error = null;
});
```

A loop that would otherwise notify once per row:

```ts
batch(() => {
  for (const row of rows) selected[row.id] = true;
});
```

Keeping a derived value from seeing an invalid intermediate state:

```ts
const range = store({ from: 0, to: 10 });
const span = compute(() => range.to - range.from);

// Without batch, span is briefly -5 after the first write
batch(() => {
  range.from = 15;
  range.to = 20;
});
```
