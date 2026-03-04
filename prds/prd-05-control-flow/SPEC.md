# PRD-05: Control Flow Components

## Overview
Special components that enable fine-grained conditional and list rendering. These are compiler-known components that receive reactive expressions and update surgically without re-running parent components.

## API Design

```tsx
// Conditional rendering
<Show when={isLoggedIn} fallback={<LoginPage />}>
  <Dashboard />
</Show>

// List rendering
<For each={items}>
  {(item) => <li key={item.id}>{item.name}</li>}
</For>

// Switch / match
<Switch>
  <Match when={route === 'home'}><Home /></Match>
  <Match when={route === 'about'}><About /></Match>
</Switch>

// Error boundary
<ErrorBoundary fallback={(err) => <p>{err.message}</p>}>
  <RiskyComponent />
</ErrorBoundary>
```

## Behaviour
- `<Show>` subscribes to `when` and mounts/unmounts children reactively; calls `onMount`/`onUnmount` on child root element
- `<For>` maintains a keyed map of DOM nodes; on array change it diffs by key and only inserts, removes, or reorders changed items
- `<Switch>` evaluates `<Match when={}>` cases in order; first truthy case wins; reactive to condition changes
- `<ErrorBoundary>` wraps rendering in try/catch; catches synchronous render errors, compute() errors, and query() rejection propagation
- Compiler fallback: direct `{condition && <El/>}` in JSX is wrapped in a compiler-generated reactive boundary anchored to the nearest parent HTML element

## Constraints
- `<For>` requires a `key` prop on child elements for O(n) reconciliation
- `<Show>` `when` prop accepts a `state()`, `compute()`, or a plain boolean (non-reactive if plain)
- `<ErrorBoundary>` does not catch errors in async event handlers — only rendering and query() promise rejections
- All control flow components produce no wrapper DOM element of their own

## Relationships
- compute() (PRD-03) drives reactivity inside Show, For, Switch conditions
- JSX compiler (PRD-04) recognises these component names and routes them to the correct implementation
- Lifecycle events onMount/onUnmount from PRD-06 are invoked by Show on its children
- query() (PRD-13) rejection errors propagate to the nearest ErrorBoundary
