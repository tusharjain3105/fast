# PRD-123 solution note

## What shipped

- `DeepReadonly<T>` in `packages/core/src/reactivity/state.ts`: readonly members all the way down,
  arrays as `ReadonlyArray`, Map and Set as their read-only views. Functions, Date, RegExp, Error,
  Promise, WeakMap/WeakSet and signals (anything with `value` + `subscribe`) are left as they are.
- `State<T>`: `get value(): DeepReadonly<T>`, `set value(next: T | DeepReadonly<T>)`,
  `peek(): DeepReadonly<T>`, `subscribe(cb: (value: DeepReadonly<T>) => void)`.
- `state(x, { readonly: false })` overload returns `MutableState<T>` (the old shape).
  `DeepReadonly`, `MutableState`, `StateOptions` exported from `@fast/core` and `@fast/core/client`.
- No runtime change: the implementation body is identical; the options argument is unused at runtime.
- `<For each>` accepts `readonly T[]` (and a reactive one), so a state array renders in `<For>`.
- `query()`'s per-request server signal typed to match `State<V>`.
- Type fixture `packages/core/tests/reactivity/state-readonly-types.test.ts` (run by `bun run check`):
  `@ts-expect-error` on nested and top-level member writes, push, index write, splice, delete, Map.set,
  a Map value's member, Set.add, `peek()` writes, array-state item writes, sort, and writes in a
  subscriber; positive cases for spread replacement, filter/map/toSorted write-back, reads of every
  nested type, Date and function members, primitives, the opt-out, and store() edits.
- `docs/reactivity/state.mdx`: read-only values, replace or use store(), a "state or store" table,
  the ReadonlyArray-into-`T[]` gotcha, and the `{ readonly: false }` off switch.

## What was decided

- The setter takes `T | DeepReadonly<T>`, not just `T`: otherwise `s.value = { ...s.value, tags }` fails
  (a `ReadonlyArray` is not assignable to `T[]`), which would break FR2.
- `subscribe()` callbacks also get `DeepReadonly<T>`: a subscriber is a read path like `peek()`.
- `query().data` stays a read-only `State<T | null>`: query data is replaced (`mutate`, refetch), never
  edited. `form()` needed no change: its internal states hold `unknown` or are only replaced.
- Studio (`packages/cli/src/studio/ui`) never mutated its state; it only passed values to functions
  typed with mutable arrays. Fixed by declaring those domain types' arrays `readonly` (`Trace.spans`,
  Catalog lists, `Param[]`, header tuples, rpc args) rather than opting out.

## Patterns this makes awkward

- Passing `s.value` to a function typed `T[]` (or an object type holding a `T[]`): a TypeScript error.
  Fix: widen the parameter to `readonly T[]`, or pass `[...s.value]`.
- `compute<T[]>(() => s.value.list)` with an explicit mutable annotation: annotate
  `compute<readonly T[]>` (blog starter and one test needed this).
- Objects whose members are readonly but arrays are not are still assignable (TS ignores `readonly`
  on properties for assignability); only arrays, tuples, Map and Set bite.
- Class instances are mapped (their fields become readonly; methods still callable), since a type
  cannot tell a class instance from a plain object.

## apps/sample

Grepped read-only: it currently has no `state()` call and no `.value` member writes (only an empty
`store()` in `stores/global.store.ts`), so nothing needs changing there today. Any future
`s.value.x = ...` becomes a type error; use `s.value = { ...s.value, x }` or a `store()`.

## What running it found

- Changed for types: blog starter (2 `compute` annotations), Studio (3 files' domain types), one SSR
  test annotation. No in-repo code, template, e2e fixture or doc example mutated a state value at
  runtime except the docs' own "what goes wrong" snippet, rewritten.
- Bench (`state()` primitive, 5M ops, median of 7, ns/op), before / after: get 3.60 / 3.82,
  set 28.66 / 28.07, set + 1 effect 40.56 / 40.15, tracked get 5.89 / 5.77. Noise; no runtime change.
- Tests: `bun run check` clean; unit `bun run test` 3328 pass 0 fail; e2e root 185, blog 21,
  prod 70, start 20, all pass.
