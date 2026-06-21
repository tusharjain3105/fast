# PRD-45: Biome → oxc Migration

## Overview

Replace Biome with the oxc toolchain: **oxlint** (`1.70.0`) for linting and
**oxfmt** (`0.55.0`, beta) for formatting. oxc's parser (`oxc-parser`) is already
used by `packages/compiler`; this PRD completes the move to a single oxc-based
front-end toolchain.

Rationale: oxlint is ~50–100× faster than Biome's linter; oxfmt is ~2× faster than
Biome's formatter, passes 100% of Prettier's JS/TS conformance tests, and has
built-in import sorting + Tailwind class sorting (so it absorbs Biome's
`assist.organizeImports` and `css.tailwindDirectives` as well).

## What Biome does today (nothing may be dropped)

`biome.json` + `bun run check` (`biome check . --write && tsc --noEmit`), wired into
`.husky/pre-commit` (`bun run check && bun test`):

1. **Lint** — `recommended` + `noUndeclaredVariables`, `noUnusedImports`,
   `noUnusedVariables` (error), `useIterableCallbackReturn` (warn),
   `noSvgWithoutTitle` (off); globals `Bun`, `process`.
2. **Format** — space indent, width 2, line width 100.
3. **Organize imports** — `assist.actions.source.organizeImports: on`.
4. **Tailwind** — `css.parser.tailwindDirectives: true`.

Codebase: **170 TS/TSX files**, **119 `biome-ignore` directives** (110 are
`lint/suspicious/noExplicitAny`).

## Target state

| Concern | Before (Biome) | After (oxc) |
| --- | --- | --- |
| Lint | `biome check` | `oxlint` (`.oxlintrc.json`) |
| Format | `biome format` | `oxfmt` |
| Import sort | Biome assist | oxfmt (built-in) |
| Tailwind | Biome css parser | oxfmt (built-in) |
| Suppression syntax | `// biome-ignore lint/<cat>/<rule>` | `// oxlint-disable-next-line <rule>` |

### Rule mapping (`.oxlintrc.json`, ESLint-v8-compatible)

| Biome | oxlint |
| --- | --- |
| `recommended: true` | `categories.correctness: "error"` |
| `correctness.noUndeclaredVariables` | `eslint/no-undef` |
| `correctness.noUnusedImports` + `noUnusedVariables` | `no-unused-vars: "error"` |
| `suspicious.useIterableCallbackReturn` (warn) | `eslint/array-callback-return: "warn"` |
| `suspicious.noExplicitAny` (110 ignores depend on it) | `typescript/no-explicit-any: "error"` |
| `a11y.noSvgWithoutTitle: off` | unset (off by default) |
| globals `Bun`, `process` | `env.node: true`, `globals.Bun: "readonly"` |

`no-explicit-any` is syntactic, so `oxlint-disable` comments are honored (the
type-aware-disable limitation, oxc #13337, does not apply). oxlint's experimental
type-aware mode is **out of scope** — `tsc --noEmit` already covers types.

## Constraints / risks

- **One-time reformat diff**: oxfmt is Prettier-conformant, not Biome-identical, so
  all ~170 files churn. Land as a single isolated `style: reformat with oxfmt` commit.
- **Rule-set delta**: oxlint and Biome don't catch identical sets — a triage pass
  reconciles new/missing findings.
- **oxfmt is beta**: versions are pinned exactly (no `@latest`) for reproducible CI.
- Formatting is behavior-neutral: `bun test` must stay **938 pass / 0 fail**.

## Validation (the "tests" for this tooling PRD)

There is no unit test for lint/format config; each task's final step asserts a gate
command instead: `oxlint` clean, `oxfmt --check` clean, `bun test` green, and zero
residual `biome` references (`grep -rn biome`).

## Out of scope

- oxlint type-aware linting.
- Editor/IDE config (no `.vscode/` in repo today).
- Changing which rules are enforced beyond the 1:1 Biome mapping.

## Relationships

- `biome.json` (removed), `package.json` scripts, `.husky/pre-commit`, root `CLAUDE.md`
  (formatting guidance), `packages/compiler` (already on `oxc-parser`).
