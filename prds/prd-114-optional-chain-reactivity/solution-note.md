# PRD-114 solution note

Merged `ac5dbf5` into `feat/prd-114` on 2026-10-17 (commits `b7b1d24`, `ac5dbf5`).

## What shipped

- `ChainExpression` and `ParenthesizedExpression` are unwrapped in every reactive-read detector in
  `packages/compiler/src/index.ts`, so `a.value?.b`, `a?.value?.b`, `s.x?.y`, `s.list?.[0]` and `fn?.()`
  over a reactive root are wrapped like plain member reads, local and imported.
- A bare local signal under `!` or unary `-` gets `.value` (`&&`, `?:` and comparisons already did);
  `typeof`, `void` and `delete` are skipped. Local `{!s.x}` on a store member is now wrapped too.
- An imported bare name that is tested (`!`, `&&`, `||`, `??`, a conditional test, a comparison) goes
  through `_unwrapImported()`: it returns `.value` only for objects `state()`/`compute()` registered in a
  WeakSet, and never touches any other object's properties.

## Decided

- Imported bare signals: made to work rather than warn (implementer's choice, accepted).
- Brand check (WeakSet) over duck typing, after review found an RxJS `BehaviorSubject`-like object would
  have been unwrapped. WeakSet over a symbol: a spread would copy an enumerable symbol, and a
  non-enumerable one costs a `defineProperty` per signal.

## What running it found

- Found by the user: `apps/sample/routes/auth/_layout.tsx` froze on `{authPreset?.value?.heading}`, and
  `<Show when={!!authPreset}>` was always true.
- Also seen in that app, not fixed here: the pages write module-level `state()` during render, which on
  the server is shared across requests (PRD-116).
- Before the fix about 25 compiler tests and 4 e2e tests failed. Golden: all 208 file and mode
  combinations byte-identical for code with no reactive root.
- `cond ? imported : x` does not unwrap the consequent, while `cond && imported` unwraps its right
  operand; harmless (`h()` unwraps a signal child) but inconsistent.
- Merged tree: check clean, unit 3163 pass 0 fail, e2e root 161, blog 21, prod 55, start 20, website 25.
  Review (Sonnet): PASS.
