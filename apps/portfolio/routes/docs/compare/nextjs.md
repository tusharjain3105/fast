---
title: "Fast compared with Next.js"
---

# Fast compared with Next.js

Next.js is the reference point for full-stack React. This page says where Fast differs, and where Next is ahead.

## The core difference

Next re-renders. Fast does not.

A state change in Next re-runs the component and React diffs the result against the previous tree. That model is why React needs `useMemo`, `useCallback`, `React.memo`, dependency arrays and the rules of hooks: all of them exist to control what happens when your code runs again.

A state change in Fast writes to the DOM nodes that read that value. Components run once, at mount, and never again. There is nothing to memoise because nothing re-runs.

```tsx
// Next
function Counter() {
  const [n, setN] = useState(0);
  console.log("render"); // logs on every click
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}

// Fast
function Counter() {
  const n = state(0);
  console.log("render"); // logs once, ever
  return <button onClick={() => n.value++}>{n.value}</button>;
}
```

The cost is that reactivity is carried by an object rather than by re-execution, so `const { value } = n` breaks it, and conditionals and lists need `<Show>` and `<For>` rather than `&&` and `.map()`.

## Feature by feature

|                         | Fast                                                                          | Next.js                                                |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| Rendering               | Fine-grained, no virtual DOM                                                  | React, virtual DOM, RSC                                |
| Component executions    | Once per mount                                                                | Once per state change                                  |
| Server/client split     | `.server.ts` filename                                                         | `"use client"` / `"use server"` directives             |
| Server functions        | `rpc()` in a `.server.ts`, one endpoint, allowlisted                          | Server Actions, stable                                 |
| Routing                 | `routes/`, filename free, exports classify                                    | `app/`, fixed filenames                                |
| Page and API at one URL | Yes                                                                           | No                                                     |
| Layouts                 | `_layout.tsx` with `<Outlet />`                                               | `layout.tsx` with `{children}`                         |
| Middleware              | `_middleware.ts`, by directory, covering pages, handlers and `rpc()`          | `middleware.ts`                                        |
| Data fetching           | `query()` with an SSR key                                                     | Async Server Components                                |
| Streaming               | No                                                                            | Yes, `<Suspense>` boundaries                           |
| ISR                     | TTL only                                                                      | TTL plus `revalidateTag` and `revalidatePath`          |
| PPR                     | `<Dynamic>`, patched client-side                                              | Experimental, holes stream in                          |
| Forms                   | `form()` with per-field signals                                               | React Hook Form, or Server Actions on a plain `<form>` |
| Progressive enhancement | No                                                                            | Yes, via Server Actions                                |
| WebSockets              | Built in, a `socket` export on a route                                        | Not on the default serverless target                   |
| SSE                     | `sse()` with heartbeat and replay                                             | Hand-rolled stream                                     |
| Database                | `createDb` on `bun:sqlite`, CLI migrations, Studio panel; any ORM is your own | Bring your own                                         |
| Auth                    | Bundled, with UI components                                                   | Auth.js, Clerk, or your own                            |
| Cache                   | `@fast/cache`, memory and Redis                                               | Framework cache, platform dependent                    |
| Runtime                 | Bun only                                                                      | Node and edge, most hosts                              |
| Ecosystem               | Small                                                                         | The largest in the category                            |

## Where Next is ahead

**Server Components ship less JavaScript than anything Fast can do.** An RSC never reaches the browser. Fast ships every component's code and splits it with `<Lazy>` and routes. For a content-heavy page with a little interactivity, Next's bundle will be smaller.

**Streaming.** Next sends the shell and streams `<Suspense>` boundaries as their data resolves, so time-to-first-byte is not held hostage by the slowest query. Fast renders the whole page before sending anything.

**Server Actions have progressive enhancement.** `<form action={fn}>` submits and works before the bundle loads. Fast's `form()` requires JavaScript. This is a genuine capability gap, not a style difference.

**Cache invalidation.** `revalidateTag` reaches every replica. `@fast/cache` bumps a version in one Redis, which is fine for one deployment and not a platform feature.

**Ecosystem and hiring.** Every problem you will hit has been hit in Next first, and the answer is on the internet. That is worth more than most feature comparisons.

## Where Fast is ahead

**Update cost.** Typing in a form field writes one text node. In Next it re-renders the component tree holding the form, which is why React Hook Form exists and why it keeps inputs uncontrolled.

**No hook rules.** `state()` is a function call. It works in a module, in a class, inside a condition, anywhere. `useState` may only be called at the top level of a component, which is why React needs a separate ecosystem for shared state.

**No dependency arrays.** `compute()` collects its own dependencies. There is no lint rule for this because there is nothing to get wrong.

**Real WebSockets.** Bun holds connections, so a `socket` export on a route file upgrades connections and `broadcast()` is one call. Most Next deployments cannot do this without a third-party service.

**Batteries that actually fit together.** Database, migrations, a database GUI, auth with UI components, sessions, and a cache with two backends, all in one install and one CLI. Assembling the Next equivalent is a day of decisions before you write a feature.

**One kind of component.** No `"use client"`, no server/client component distinction to reason about at every boundary, no serialisation rules for props crossing it.

## Choosing

Choose Next when you need streaming or progressive enhancement, when your deployment target is not Bun, when the team is React-fluent and hiring matters, or when the ecosystem is doing real work for you.

Choose Fast when the page is highly interactive rather than content-heavy, when you want real-time as a framework feature rather than a service, when Bun is acceptable, and when a small batteries-included stack beats a large assembled one.

The honest summary: Next is the mature, safe, capable choice with a heavier client model. Fast is a lighter client model with a smaller, younger everything-else.
