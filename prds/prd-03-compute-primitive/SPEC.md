# PRD-03: compute() Primitive

## Overview
`compute()` is a synchronous derived value that auto-tracks `state()` and `store()` dependencies. It is lazy (only evaluates when read), memoized (caches until deps change), and can be subscribed to externally. It uses the tracking context established in PRD-01.

## API Design

```ts
const full = compute(() => user.first + ' ' + user.last)

full.value           // read — triggers lazy evaluation if stale
full.subscribe(cb)   // external subscription — fires when computed value changes
```

## Behaviour
- Lazy evaluation — the getter function does not run until `.value` is first read
- Memoization — result is cached; re-evaluation only happens when a tracked dependency changes
- Dependency auto-tracking — compute() pushes itself onto the tracking stack before running the getter and pops after; any state() or store() reads inside register it as a dependency
- When a dependency changes, the cached value is invalidated and subscribers are notified
- External subscriptions receive the new computed value; compute() re-evaluates eagerly when subscribers exist
- Nested compute() — an inner compute() tracks its own dependencies independently from any outer compute()

## Constraints
- Synchronous only — getter must be a pure synchronous function (use query() for async)
- Circular dependencies between compute() instances are not supported and will throw
- Works in both browser and SSR environments; subscriptions are no-ops on server
- TypeScript: fully generic — compute<T>(() => T) infers T automatically

## Relationships
- Depends on the reactive tracking context from PRD-01 (state() tracking stack)
- JSX compiler (PRD-04) wraps dynamic JSX expressions in compute() automatically
- Control flow components (PRD-05) receive compute()-wrapped signals as their `when`/`each` props
- query() (PRD-13) uses the same tracking context to detect reactive dependencies
