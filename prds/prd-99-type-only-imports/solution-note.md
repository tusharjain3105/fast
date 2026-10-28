# PRD-99 solution note

Done: merged (commit `d3fb8e7`).

## What shipped

- Every dev-server browser transpile goes through one helper (`packages/cli/src/browser-transpile.ts`)
  with `trimUnusedImports: true`, so imports used only as types (and unused imports) are dropped;
  used values, JSX-only component imports and side-effect imports are kept.
- When the app's tsconfig sets `verbatimModuleSyntax` (read at startup, relative `extends` followed),
  app modules keep their imports as written. Framework modules always trim.
- `fast build` already dropped them (Bun.build); a CLI test and the production e2e now guard it.

## What running it found

- Bun.Transpiler keeps unused imports by default, so `import { Ctx } from "@fast/core"` (valid
  TypeScript) asked the browser for an export that does not exist.
