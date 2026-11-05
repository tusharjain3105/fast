## What is Fast

Fast is a complete end-to-end web framework built on Bun. Its core differentiator is **fine-grained reactivity** — components execute once, and only the specific DOM nodes that depend on a changed signal update. No virtual DOM, no manual memoization.

Full product vision and API design: `PRODUCT.md`

## Commands

```bash
# Run all tests
bun test

# Run tests for a specific package
bun test packages/core/tests/

# Run a single test file
bun test packages/core/tests/reactivity/state.test.ts

# Run tests matching a pattern
bun test --test-name-pattern "batch"

# Lint
bun run lint

# Format
bun run format
```

## Repository Structure

```
pulse-v1/
  packages/
    core/          @fast/core: reactivity, DOM, router, SSR, RPC, HMR
    cli/           @fast/cli: dev server, build, Studio, database commands
    compiler/      @fast/compiler: JSX transform on oxc-parser + MagicString
    auth/          @fast/auth: Better Auth behind Fast provider factories
    session/       @fast/session
    cache/         @fast/cache: memory and Redis adapters
    create-fast/   the `bun create fast` scaffolder
  apps/
    starters/      create-fast's starter apps (blog), each with its own e2e
    website/       the public site
  docs/            the reference, five sections per page
  tests/e2e/       framework-level Playwright specs and their fixture app
  tests/e2e-prod/  the same fixture, built and started: what a built app serves
  prds/            one folder per feature, plus INDEX.md and two roadmaps
  PRODUCT.md       full framework design document
```

Every package mirrors `src/` with `tests/`.

## Development Workflow

All features follow this workflow (defined in the root `CLAUDE.md` / `PRODUCT.md`):

1. Read the PRD: `prd.md` in newer folders, `SPEC.md` in those written before PRD-46
2. Read `prds/prd-XX-*/prd.json` for the task breakdown
3. **Write tests first** (TDD), in the `tests/` tree of whichever package owns the work
4. Implement in that package's `src/`
5. Set `"passes": true` in `prd.json` for each completed task
6. Write `solution-note.md`: what shipped, what was decided, and what running it found
7. Run `bun run prds:index` so `INDEX.md` matches the directories

`prds/INDEX.md` is generated. Edit the PRDs, then regenerate; never edit the index.

## Reactivity Engine Architecture

The reactivity engine has four interdependent layers. Implement and understand them in this order:

### 1. `env.ts` — Environment detection
Single flag: `isSSR`. Controls whether subscriptions and tracking are active. In Bun's test environment `document` is undefined, so `isSSR` defaults to `true` — **tests must call `_setSSR(false)` in `beforeEach` / `afterEach`** to exercise browser behaviour.

### 2. `context.ts` — Tracking context
A module-level `activeEffect` variable. `withTracking(effect, fn)` sets the active effect, runs `fn`, then restores the previous. Any primitive that reads a signal inside `fn` registers `effect` as a subscriber. Nested `withTracking()` calls are automatically isolated via save/restore.

### 3. `batch.ts` — Batch notifications
A depth counter + `Set<() => void>`. `queueNotification(fn)` either calls `fn` immediately or enqueues it. `batch(fn)` increments depth, runs `fn`, decrements, then flushes on outermost exit. The `Set` deduplicates: each primitive holds a **stable `notify` function reference** — multiple writes to the same signal in one batch result in exactly one notification.

### 4. Primitives — `state.ts` / `store.ts`
Both use `context.ts` for tracking and `batch.ts` for notifications.

**`state(initial)`** — value-level tracking. Two subscriber sets internally: `effects` (re-run functions from `withTracking`) and `subscribers` (value callbacks from `.subscribe()`). Skips notification when `Object.is(old, new)` is true.

**`store(initial, options?)`** — property-level tracking via Proxy. One `Map<path, Set<Effect>>` per store instance. Each property path (e.g. `"address.city"`) has its own subscriber set and a stable notifier function. Deep by default — nested objects and arrays are recursively proxied on access (lazy). `{ shallow: true }` disables deep proxying. WeakMap cache ensures `store.address === store.address` (same Proxy reference). **Array edge case**: setting an index beyond current length implicitly updates the raw array's `length` before any explicit `length` assignment — the set trap detects this and also notifies `length` subscribers.

### Primitives yet to be implemented (PRD-03+)
`compute()`, `query()`, `form()` — all build on the same `context.ts` + `batch.ts` infrastructure.

## Test Conventions

- Test files mirror source: `tests/reactivity/state.test.ts` → `src/reactivity/state.ts`
- Every `describe` block that exercises browser behaviour must set `_setSSR(false)` in `beforeEach` and `_setSSR(true)` in `afterEach`
- SSR-specific `describe` blocks rely on the default Bun environment (no `document`) — no override needed
- `withTracking(effect, fn)` is the test harness for verifying that a primitive correctly registers dependencies

## Coding Guidelines

These patterns are enforced across the entire codebase. Follow them exactly — do not introduce alternative styles.

### TypeScript

- **No classes.** Use factory functions that close over private state via closures.
- **Explicit return types** on every non-trivial function: `function foo(): void`, `function bar(): T`.
- **No `any`.** Use generics (`<T extends object>`) or `unknown` with narrowing.
- `const` by default. Use `let` only when reassignment is required — never `var`.
- `interface` for public API shapes exposed to consumers. `type` for internal options/unions.
- `??` for nullish coalescing, `?.` for optional chaining. Avoid `||` for defaults.

### Equality and Identity

- Use `Object.is(a, b)` for same-value equality checks (not `===`). Handles `NaN` and `-0` correctly.
- Use `Reflect.get(obj, key, obj)` and `Reflect.set(obj, key, value)` inside Proxy traps — never direct property access on the raw target.

### Functions and Naming

- Named function declarations for top-level and module-level functions:
  ```ts
  function track(path: string): void { ... }   // correct
  const track = (path: string) => { ... };      // avoid at module level
  ```
- Arrow functions are fine for callbacks and inline expressions.
- Descriptive, intention-revealing names. No abbreviations unless they are universally understood (`fn`, `cb`, `obj`).

### Comments

- Comment the **why**, not the **what**. Code explains what; comments explain why.
- Inline comments for non-obvious decisions:
  ```ts
  // Skip Symbol keys — they are internal JS machinery and not developer-visible data properties.
  if (typeof key === "symbol") return value;
  ```
- Do not add comments to self-evident code.

### Formatting (enforced by `bun fmt`) + Linting (oxlint)

- 2-space indentation.
- Double quotes for strings.
- 100-character line width.
- Imports are sorted by `bun fmt` (`sortImports` in the `[fmt]` section of `bunfig.toml`); do not hand-order them.
- Run `bun run format` (`bun fmt`) and `bun run lint` (oxlint) before committing — or `bun run check` for both plus `tsc`.
- Suppress a lint rule inline with `// oxlint-disable-next-line <rule> -- <reason>` (never `biome-ignore`).

### Reactivity Patterns

- Every primitive that participates in `batch()` must hold a **stable `notify` function reference** — create it once and reuse it. A new closure per notification call breaks `Set`-based deduplication.
- Guard all tracking with `if (isSSR) return` at the top of `track()` equivalents.
- Use early returns as guard clauses rather than wrapping logic in `if` blocks.

### Test Files

- Describe block naming: `describe("primitive(): topic")`.
- Test naming: `it("verb phrase")` or `it("condition: expected outcome")`.
- No em dashes in test names, comments or docs; use a colon, comma or hyphen.
- Section dividers between `describe` blocks:
  ```ts
  // ---------------------------------------------------------------------------
  // Task N: Description
  // ---------------------------------------------------------------------------
  ```
- Every `describe` block that tests browser behaviour must have:
  ```ts
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  ```
- SSR-specific tests rely on the default Bun environment — no override needed, but restore at the end:
  ```ts
  it("SSR mode: ...", () => {
    _setSSR(true);
    // ... test body ...
    _setSSR(false);
  });
  ```
- Use `it()` not `test()`.
- `_` prefix denotes test-only or internal-only exports (e.g. `_setSSR`).

## PRD Conventions

Each `prd.json` is an array of task objects:
```json
{
  "category": "functional|non-functional",
  "description": "...",
  "steps": ["Step 1: ...", "Step 2: ...", "Step 3: ..."],
  "passes": false
}
```
Set `"passes": true` only after all tests for that task pass. Max 5 tasks per PRD.

## Testing
- Always do `bun check` after implementing a feature
- After each feature implementation, Add examples in `packages/example/src/demos/` and run `bun run packages/example/src/index.ts` to verify the feature works as expected.
- e2e ports are per checkout (path-hash offset on the old base ports), so two checkouts can run e2e at once. `FAST_E2E_PORT_OFFSET=0` restores the old fixed ports.
- `FAST_E2E_REUSE=1` reuses an already running server (dev and blog configs only; start and production always build and start fresh). A busy port otherwise fails fast with one line.
