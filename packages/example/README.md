# @fast/example

Integration demos for Fast primitives. Each demo exercises one or more features end-to-end and validates outcomes with `console.assert()`.

## Run

```bash
bun run packages/example/src/index.ts
```

Or from inside the package:

```bash
cd packages/example
bun run start
```

## Expected output

```
=== Fast Example ===

[counter] read/write OK
[counter] effect fired — value is 6
[counter] withTracking OK
[counter] batch OK — 3 writes → 1 notification, final value: 12
[counter] same-value skip OK
[user-profile] initial read OK
[user-profile] name.first isolation OK
[user-profile] address.city isolation OK
[user-profile] object replacement OK
[user-profile] proxy cache OK
[todo-list] initial read OK
[todo-list] index isolation OK
[todo-list] push OK — length: 4
[todo-list] pop OK — length: 3
[todo-list] iteration tracking OK — collected: buy coffee, write tests, ship it

=== Summary ===
  PASS  counter
  PASS  user-profile
  PASS  todo-list

All demos passed.
```

## Adding a new demo

1. Create `src/demos/<feature>.ts` exporting `run<Feature>Demo(): void`
2. Import and call it in `src/index.ts` inside `run("<feature>", run<Feature>Demo)`
3. Use `console.assert(condition, "[<feature>] message")` for all checks
