---
title: "Introduction to Fast"
---

# Introduction to Fast

Fast is a complete, end-to-end, fine-grained reactive web framework built on **Bun**. It is designed for developers who want the performance of fine-grained reactivity without the overhead of complex state management or virtual DOM diffing.

## Vision

Most web frameworks make you choose: performance or developer experience, flexibility or batteries-included, frontend or full-stack. Fast refuses that tradeoff.

Fast is:

- **Performant by default**: Fine-grained reactivity ensures only what changed updates.
- **No Virtual DOM**: Direct DOM manipulation driven by reactive signal subscriptions.
- **Batteries-included**: Routing, state, forms, database, auth, and real-time — all in one package.
- **Bun-first**: Built for the Bun runtime, leveraging its native speed and APIs.

## Core Principles

| Principle                            | Meaning                                                |
| ------------------------------------ | ------------------------------------------------------ |
| **Fine-grained by default**          | Only what changed updates. No unexpected re-renders.   |
| **No virtual DOM**                   | Direct DOM manipulation via signals.                   |
| **Non-reactive component execution** | Components run once. Reactivity lives in primitives.   |
| **Close to native**                  | Minimal abstraction over native HTML and browser APIs. |
| **Batteries included**               | One install for everything you need.                   |
| **TS-First**                         | Robust typing across the entire framework.             |

## How it Works

In Fast, components execute exactly **once**. When a piece of state changes, Fast doesn't re-run your entire component or diff a virtual tree. Instead, it surgically updates only the specific DOM nodes that depend on that state.

```tsx
function Counter() {
  const count = state(0);

  // This component runs once.
  // Only the text node below updates when count.value changes.
  return (
    <div>
      <p>Count: {count.value}</p>
      <button onClick={() => count.value++}>Increment</button>
    </div>
  );
}
```

Next, head to [Get Started](/docs/getting-started) to set up your first Fast project and open Fast Studio.
