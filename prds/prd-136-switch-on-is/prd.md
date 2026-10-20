# PRD - PRD-136: `<Switch on>` and `<Match is>` compare one value against many cases

**Type:** feature
**Services:** `@fast/core`, `@fast/compiler`, docs
**Depends on:** none
**Approved:** 2026-10-20 (user: `on` / `is`, arrays allowed, `<Match default>`)

## Overview

`<Switch>` picks the first `<Match when={condition}>` whose condition is truthy. Switching on one
value means repeating it in every case (`status.value === "loading"`, `status.value === "error"`),
which is noisy and invites typos. Most languages let a switch name its subject once and list values.
`Match` already stores a condition and a children thunk and `Switch` already picks the first truthy
one (`packages/core/src/dom/control-flow.ts`), so a value form compiles to the same shape.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Prop names | `on` on `Switch`, `is` on `Match` (approved) | `with` / `case` |
| Comparison | `Object.is(on, is)`, as the rest of Fast does | `===` |
| Several values per case | `is={["error", "timeout"]}` matches any element | Single value only |
| Fallback | `<Match default>` matches when no earlier case did | `when={true}` as the only catch-all |
| Mixing | `on`/`is` and `when` in one `Switch` is a dev-time error naming the file and line; production takes the first form seen | Allow mixing |
| `on` reactivity | Any reactive value (state, store member, compute), wrapped by the compiler like `when` | |
| Order | First matching case wins, `default` is evaluated last wherever it is written | Position-dependent default |
| `default` with `is`/`when` | `<Match default is=...>` or `<Match default when=...>` is a dev-time error (the extra prop would be silently ignored); production treats it as a plain default | Silently ignore |
| Off switch | Opt-in by prop: `when` is unchanged and nothing is forced | |

## The shape

```tsx
<Switch on={status}>
  <Match is="loading"><Spinner /></Match>
  <Match is={["error", "timeout"]}><Oops /></Match>
  <Match default><Idle /></Match>
</Switch>
```

`on={status}` accepts the signal itself or `status.value`; `is` values are plain, not reactive.

## Functional requirements

**FR1 Value cases.** `<Switch on={x}>` renders the first `<Match is={v}>` with `Object.is(x, v)`,
and re-renders only the branch when `x` changes. `NaN` matches `NaN`.
**FR2 Lists.** `is` accepts an array; the case matches when any element is `Object.is`-equal. An
empty array never matches.
**FR3 Default.** `<Match default>` renders when no other case matches, wherever it is written. Two
defaults is a dev-time error.
**FR4 No mixing.** A `Switch` with `on` whose `Match` has `when` (or the reverse), or a `Match` with
both `is` and `when`, throws in dev with file and line.
**FR5 SSR and hydration.** Server output, branch ids and hydration adoption match the existing
`when` form, including the mismatch warning.
**FR6 Types.** `on`/`is` autocomplete; `is` is typed against the `on` value when both are visible to
the type checker. `when` form is untouched.

## Testing

- Core unit tests in `packages/core/tests/dom/control-flow.test.ts`: FR1 to FR4, client and SSR.
- Compiler test: `on` is wrapped as a reactive condition and `is` is left plain.
- Type test for FR6.
- e2e: a fixture page switching on a state value that hydrates and updates.

## Migration

- `docs/components/control-flow.mdx`: new section, example and a row in the API table.
- `prds/FEATURES.tsv`: a row under Components.
- No app or template changes: `when` keeps working.

## Out of scope

- Pattern matching on object shapes or ranges (use `when`).
- A `<Match is>` fallthrough between cases.

## Review log

| Comment | Decision | Where |
|---|---|---|
| Reviewer: `default` combined with `is`/`when` was silently ignored (2026-10-20) | Dev-time error, production ignores the extra prop. Proposed by PM, approved by the user 2026-10-21 (kept as an error rather than silently ignored) | Decisions, FR3 |
