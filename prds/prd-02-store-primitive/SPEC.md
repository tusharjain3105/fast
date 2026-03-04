# PRD-02: store() Primitive

## Overview
`store()` is the deep reactive primitive in Fast. Unlike `state()` which tracks value replacement, `store()` uses JavaScript Proxy to track individual property access at any nesting depth. Mutations to nested properties only notify computes that actually read those specific properties.

## API Design

```ts
const user = store({ first: 'John', last: 'Doe', address: { city: 'NYC' } })

user.first = 'Jane'           // triggers only computes reading user.first
user.address.city = 'LA'      // triggers only computes reading user.address.city
user.address.zip = '90001'    // triggers only computes reading user.address.zip

// Arrays
const list = store(['a', 'b', 'c'])
list[0] = 'z'    // triggers computes reading index 0
list.push('d')   // triggers computes reading length or iterating
```

## Behaviour
- Returns a Proxy directly — no .value wrapper needed
- Deep by default — nested objects and arrays are recursively proxied
- Property-level granularity — only computes that accessed a specific property are notified
- Array support — index access, length, and iteration methods tracked individually
- Opt-out: store(obj, { shallow: true }) disables deep proxying

## Constraints
- No .value wrapper — direct property access and mutation
- Works at module level (not tied to component lifecycle)
- SSR: mutations work but subscriptions are no-ops
- TypeScript: store<T>(initial: T) preserves full type of T — no Proxy type leakage

## Relationships
- Shares the same tracking context as state() — compute() works with both transparently
- form() uses store() internally for reactive field state
- query() uses store() internally for { data, loading, error, state } result object
- Fast.url is internally a store()
