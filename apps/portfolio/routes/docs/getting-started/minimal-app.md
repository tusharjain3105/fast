---
title: "Your First Fast App"
---

# Your First Fast App

Fast is file-based: a component exported as `default` from `routes/index.tsx` is served at
`/`. Open the generated `routes/index.tsx` and replace it with this minimal counter:

```tsx
import { state } from "@fast/core";

export default function Page() {
  const name = state("World");

  return (
    <main>
      <h1>Hello, {name.value}!</h1>
      <input bind:value={name} />
    </main>
  );
}
```

With `bun fast dev` running, visit [http://localhost:3000](http://localhost:3000) and type
in the input — the heading updates instantly.

## Key concept: components run once

The `Page` function runs **once** when the page mounts. It sets up the `name` signal and
creates the DOM. When you type, `name.value` changes and Fast updates **only** the text
node inside the `<h1>` that depends on it — it does not re-execute `Page`, diff a virtual
tree, or re-create any DOM.

## Reactive bindings are automatic

Fast's compiler wraps dynamic expressions like `{name.value}` in fine-grained reactive
bindings for you. There are no hooks, no dependency arrays, and no manual memoization —
reading `.value` in JSX is all it takes to make a binding reactive. `bind:value={name}`
goes the other way too: typing writes the signal, with no handler.

## Add another route

Create `routes/about.tsx` and it's instantly served at `/about`:

```tsx
export default function About() {
  return <h1>About</h1>;
}
```

You can watch every route the dev server knows about — plus live request logs and a live
reactivity graph — in [Fast Studio](/docs/getting-started/studio).

## Next steps

Dive into the core [Reactivity Primitives](/docs/reactivity/state) — `state`, `store`,
`compute`, `query`, and `form` — that power every Fast app.
