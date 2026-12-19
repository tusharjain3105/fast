---
title: "ErrorBoundary"
---

# ErrorBoundary

Catch an error in a subtree and show a fallback instead of losing the page.

## API

```tsx
interface ErrorBoundaryProps {
  fallback: Node | ((err: Error, reset: () => void) => Node);
  children?: Node | (() => Node);
}
```

Import from `@fast/core` or `@fast/core/client`.

| Prop       | Behaviour                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fallback` | Called with the caught error and a `reset` function, returns the replacement subtree. `reset()` throws the fallback away and builds the children again |
| `children` | Wrapped in a thunk by the compiler so the build can happen inside a `try`/`catch`                                                                      |

What a boundary catches:

| Source                                                                                    | Caught |
| ----------------------------------------------------------------------------------------- | ------ |
| A throw while the children build, on the client, during hydration and in SSR              | Yes    |
| A `compute()` created inside the subtree that throws when it re-runs                      | Yes    |
| A `.subscribe()` callback (an effect) registered inside the subtree that throws           | Yes    |
| An `onBeforeRender` or `onRender` hook on an element inside the subtree that throws       | Yes    |
| A `form()` validator that throws on change or blur, for a form created inside the subtree | Yes    |
| An event handler, a `setTimeout`, a rejected promise, a validator run by `submit()`       | No     |

A caught error swaps the whole subtree for the fallback once, and it is not rethrown to whatever wrote the signal. Nested boundaries catch innermost first. A fallback that throws, when it is built or later from a `compute()` inside it, goes to the next boundary out; with no boundary out, it reaches the trigger.

A boundary owns what was created while it built, not what it displays. A `compute()` created inside boundary A and shown inside boundary B is caught by A, and A swaps to its fallback while B keeps its content.

Content the subtree no longer shows is retired: a hidden `<Show>` branch, an inactive `<Match>`, a removed `<For>` row, a `{cond && <Widget />}` branch that turned false, and a fallback thrown away by `reset()`. A compute left behind in retired content may still re-run, but its throw is dropped; it swaps nothing and does not reach the write. Control flow builds each branch or row under the boundary it was created in, so a branch built by a write from inside another boundary does not join that boundary.

Works in SSR string mode too: a throw during the server render is caught and the fallback is serialised in place, so a broken component degrades to a fallback rather than a 500.

For errors no boundary sees, install the global handlers:

```ts
import { installErrorHandlers } from "@fast/core/client";

installErrorHandlers(({ message, error }) => { ... });
```

That covers `window.onerror` and unhandled promise rejections.

## Why

The thunk is the first half of the mechanism. `children` arrives as a function rather than as an already-built subtree, so `ErrorBoundary` can call it inside a `try`. If children were built eagerly by the caller, the throw would happen before the boundary ever ran and there would be nothing to catch.

The second half is an owner scope. Fast components run once, so "during render" is a single moment at mount, and an error from a `compute()` re-running after a click would otherwise surface from the click, with the broken UI left on screen. While a boundary builds its children it is the current owner, and every `compute()` and `.subscribe()` callback created in that build records it. When one of them throws later, the error goes to its owner, which swaps in the fallback. `<Show>`, `<Switch>`, `<For>` and a compute that builds DOM give each branch, row or run its own scope under that owner, and clearing the branch retires the scope. The owner is read once when the compute or callback is created: code with no boundary around it runs exactly as before, with no `try` on any write.

Event handlers, timers and promises stay out of scope, as in React. A handler's throw is the handler's to deal with, and it is reported like any uncaught error; a write it makes before throwing still reaches computes in the subtree, and those are caught.

## How to use

```tsx
<ErrorBoundary
  fallback={(err, reset) => (
    <div className="notice notice-error">
      <p>{err.message}</p>
      <button onClick={reset}>Try again</button>
    </div>
  )}
>
  <RiskyWidget />
</ErrorBoundary>
```

A widget whose `compute()` throws after a state change shows the fallback, and `reset()` builds it again from scratch:

```tsx
function RiskyWidget() {
  const age = state(Math.floor(Math.random() * 100));
  const label = compute(() => {
    if (age.value < 18) throw new Error(`Too young: ${age.value}`);
    return `Age ${age.value}`;
  });
  return (
    <div>
      <p>{label}</p>
      <button onClick={() => (age.value = Math.floor(Math.random() * 100))}>Change</button>
    </div>
  );
}
```

Put boundaries where a failure has a sensible local fallback: one widget on a dashboard, one card in a feed. A single boundary at the root turns any error into a blank page, which is what you already had.

For async work, catch at the source rather than expecting the boundary to see it:

```tsx
const feed = query(() => loadFeed(), { key: "feed" });

<Show when={compute(() => feed.error.value !== null)}>
  <p>{compute(() => feed.error.value?.message ?? "")}</p>
</Show>;
```

`query()` already routes rejections into an `error` signal, which is the async equivalent of a boundary.

## Compared with

|                      | Fast                                | Next.js                                             | Astro                  | TanStack Start              |
| -------------------- | ----------------------------------- | --------------------------------------------------- | ---------------------- | --------------------------- |
| API                  | `<ErrorBoundary fallback={fn}>`     | `error.tsx` per route segment, or a class component | None built in          | `errorComponent` on a route |
| Granularity          | Anywhere in the tree                | Route segment, or manual class boundary             |                        | Route                       |
| Errors after mount   | Computes and effects in the subtree | Re-renders in the subtree                           |                        | Re-renders in the route     |
| Catches async        | No                                  | No                                                  |                        | No                          |
| Server render errors | Yes, fallback is serialised         | Yes, via `error.tsx`                                | Build or request error | Yes                         |
| Reset and retry      | `reset()` passed to the fallback    | `reset()` passed to the fallback                    |                        | Built in                    |

Next's route-level `error.tsx` is more convenient for the common case, because you get a boundary per route without writing one. Fast's version is a component rather than a file convention because boundaries here are most useful below route level, around a single widget, where a file convention cannot reach.

Where React catches an error from a later re-render, Fast catches it from the `compute()` or effect that re-ran, which is the same moment: Fast has no re-render, only the reactive pieces that changed. This is Solid's model.

## Examples

Per-card isolation in a feed, so one malformed riff does not blank the page:

```tsx
<For each={riffs}>
  {(riff) => (
    <ErrorBoundary
      key={riff.id}
      fallback={() => <li className="card">This riff could not be shown.</li>}
    >
      <RiffCard riff={riff} />
    </ErrorBoundary>
  )}
</For>
```

A boundary that reports as well as displays:

```tsx
<ErrorBoundary
  fallback={(err) => {
    void fetch("/api/client-errors", {
      method: "POST",
      body: JSON.stringify({ message: err.message }),
    });
    return <p>Something went wrong here.</p>;
  }}
>
  <Chart />
</ErrorBoundary>
```

Global handlers for everything a boundary cannot see:

```ts
// entry.client.ts
installErrorHandlers(({ message }) => {
  document.getElementById("global-error")!.textContent = message;
});
```
