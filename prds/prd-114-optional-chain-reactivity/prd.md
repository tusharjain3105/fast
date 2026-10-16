# PRD - PRD-114: Optional-chain reads and signal truthiness are reactive

**Type:** bug fix
**Services:** `@fast/compiler`, docs
**Depends on:** PRD-112, PRD-113 (imported-root reads)
**Approved:** 2026-10-16 (PM, on the user's delegation; found by the user in `apps/sample` auth layout)

## Overview

The compiler never wraps a JSX read that uses optional chaining. `{preset.value?.heading}`,
`{preset?.value?.heading}` and `{s.user?.name}` render once and never update, whether the state,
compute or store is local or imported. oxc parses `a?.b` as a `ChainExpression`, and the reactive-read
detection (`containsReactiveIdentifier` and the imported-root path in `packages/compiler/src/index.ts`)
has no case for it, so the whole expression is treated as static. `?.` is in most real templates.

Second, a bare signal used for its truthiness, `<Show when={!!preset}>` or `{flag && <X/>}` where
`preset` is a `compute()`, tests the signal object, which is always truthy. For a local signal the
compiler appends `.value` to a bare identifier in some positions but not inside `!`/`!!`, a logical or
a conditional test in an attribute.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Optional chains | Treated exactly like the same expression without `?.`: a chain whose root is reactive (local signal, store, imported root) is wrapped in every position plain member reads are (children, attributes, component props, `when`) | |
| Bare local signal inside an expression (`!x`, `!!x`, `x && ...`, `x ? a : b`, `x === y`) | `.value` is appended, as for a bare identifier child, so the read is tracked | Warn only |
| Bare imported value inside such an expression | The compiler cannot know it is a signal; the runtime helper (`_readImported`) unwraps a bare signal operand in these positions only if that is cheap and exact; otherwise a dev warning when a signal object reaches `!`/`&&`/a conditional test. Implementer picks and reports | Do nothing |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** `{a.value?.b}`, `{a?.value?.b}`, `{s.x?.y}`, `{s.list?.[0]}` and `{fn?.()}` over a reactive root
update when the source changes, local and imported, in SSR, hydration and client render.
**FR2** `<Show when={!!preset}>` and `{flag && <X/>}` with a local `compute()`/`state()` track `.value`.
**FR3** For an imported signal in the same positions, either it works or dev prints a warning naming the
file and line.
**FR4** Expressions with no reactive root compile byte-identically (golden unchanged).

## Testing

- Compiler unit tests for each FR1 form, local and imported, and each FR2 position.
- e2e (root and production): a page where clicking changes a `compute()` that yields an object read
  with `?.`, and a store member read with `?.`; a `<Show when={!!c}>` toggles.
