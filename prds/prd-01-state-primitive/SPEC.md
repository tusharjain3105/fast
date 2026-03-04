# PRD-01: state() Primitive

## Overview
`state()` is the foundational shallow reactive primitive in Fast. It holds a single value and notifies subscribers when that value is replaced. It is the source of truth for all reactive updates in the system.

## API Design

```ts
const count = state(0)
count.value        // read current value
count.value = 1    // write — triggers subscribers
count.subscribe((next) => console.log(next))  // external subscription
```

## Behaviour
- Shallow tracking only — replacing `.value` triggers updates
- Mutating a nested property on an object value does NOT trigger (use store() for that)
- Multiple subscribers supported — all notified on change
- Batch updates supported — multiple state changes in one tick coalesced into one notification
- Can be declared at module level (not tied to component lifecycle)

## Constraints
- Works in both browser and SSR environments
- SSR: state() is allowed but subscriptions are no-ops (no DOM to update)
- TypeScript: fully generic — state<T>(initial: T) infers T automatically

## Relationships
- compute() reads state() values and auto-tracks them as dependencies
- store() builds on the same subscription model but uses Proxy for property-level tracking
- query() uses state() internally to hold loading/data/error status
