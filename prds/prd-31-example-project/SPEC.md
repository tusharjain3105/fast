# PRD-31: Example Project

## Overview
A `packages/example` workspace package that serves as a living integration harness for Fast primitives. As each PRD is completed, the example project is extended to demonstrate and manually verify the feature end-to-end. It is not a test suite — it is a runnable app you open in a browser (or inspect in the terminal for server output).

## Purpose
- Provide a single place to verify that primitives compose correctly together
- Surface integration bugs that unit tests in isolation cannot catch
- Act as the canonical usage reference when implementing later PRDs

## Package

```
packages/example/
  package.json          — name: @fast/example, depends on @fast/core
  src/
    index.ts            — entry point, wires together all feature demos
    demos/
      counter.ts        — state() + compute() demo
      user-profile.ts   — store() deep reactivity demo
      todo-list.ts      — store() array + compute() filtered list demo
      async-user.ts     — query() demo (added in PRD-13)
  README.md             — how to run the example
```

## Running

```bash
bun run packages/example/src/index.ts
```

Output is logged to the terminal — no browser required for primitives-only demos. Later demos (JSX, routing) will launch a dev server.

## Scope per PRD

| PRDs implemented | Demo added             |
|------------------|------------------------|
| 01–02            | counter + user-profile |
| 03               | computed full-name     |
| 13               | async-user (query)     |
| 14–15            | form demo              |

## Constraints
- The example package must always run cleanly (`bun run packages/example/src/index.ts` exits 0 for console-only demos)
- No test framework in the example — assertions use `console.assert()`
- Importing from `@fast/core` directly (workspace link) — no build step required
