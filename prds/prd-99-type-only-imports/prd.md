# PRD - PRD-99: Imports used only as types never reach the browser

**Type:** bug fix
**Services:** `@fast/cli`
**Depends on:** PRD-97 merged first (both edit `packages/cli/src/index.ts`)
**Approved:** 2026-10-11 (PM, on the user's delegation; reported by the user)

## Overview

The user's page `import { Ctx } from "@fast/core"` (no `type` keyword, valid TypeScript without
`verbatimModuleSyntax`) failed in the browser with "The requested module '@fast/core' does not
provide an export named 'Ctx'". `Ctx` is a type-only export (`packages/core/src/index.ts:15`).
The dev server transpiles browser modules with `new Bun.Transpiler({ loader, target: "browser" })`
(`packages/cli/src/index.ts` ~950, 1854, 2024, 2094), and Bun keeps unused imports by default, so
the type import survives into the browser. With `trimUnusedImports: true`, Bun drops it, keeps used
values and keeps side-effect imports, which is TypeScript's own rule.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Fix | `trimUnusedImports: true` on every browser transpile in the dev server, and the same guarantee for `fast build` output | Ask users to write `import type` |
| `verbatimModuleSyntax` | When an app's tsconfig sets it, keep imports as written (TypeScript would) | Ignore the setting |
| Off switch | None: a bug fix matching TypeScript | |

## Functional requirements

**FR1** A route or component that imports a type without `type` loads in the browser in `fast dev`
and after `fast build`.
**FR2** Used value imports and side-effect imports (`import "./x"`) are kept.

## Testing

- CLI tests for the dev transpile: type-only, unused, used and side-effect imports.
- e2e in the fixture app: a page with `import { Ctx } from "@fast/core"` loads and hydrates in dev and
  in the production config.
