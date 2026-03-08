# Specification: Reactive Conditional and Logical Expressions

## Problem Statement
Currently, top-level reactive expressions like `{count.value}` or `{state.foo}` are auto-wrapped in reactivity by the Fast compiler. However, complex expressions such as `ConditionalExpression` (ternary `A ? B : C`) or `LogicalExpression` (`A && B`, `A || B`) containing reactive variables inside JSX interpolations are not correctly identified as reactive if the outermost node isn't explicitly handled. This leads to them rendering once and never updating (e.g., `{themeStore.dark ? "Light" : "Dark"}`).

## Requirements
The Fast compiler must automatically detect when a JSX expression contains reactive identifiers or store accesses, even if they are nested inside ConditionalExpressions or LogicalExpressions, and wrap them appropriately so they update automatically.

## Scope
1. Update AST traversal (`containsValueAccess`, `containsReactiveIdentifier`, `containsStoreAccess`) in `packages/compiler/src/index.ts` to correctly recurse into `ConditionalExpression` and `LogicalExpression`.
2. Ensure the compiler transforms them correctly without manual `compute` wrapping by the user.
3. Validate via TDD in `packages/compiler/tests/transform.test.ts`.

## Deliverables
- Comprehensive tests for ternaries and logical operators in JSX interpolations.
- Updated `packages/compiler/src/index.ts` to fix the reactivity tracking.
- Verified working example in `apps/website/pages/_layout.tsx`.
