# PRD-04: JSX Compiler

## Overview
The JSX compiler transforms TSX into Fast's fine-grained reactive DOM operations. Components execute once (non-reactive). Dynamic JSX child expressions are wrapped in `compute()` by the compiler. The JSX factory creates real DOM nodes directly — no virtual DOM.

## API Design

```tsx
// Source — written by developer
function MyComponent() {
  const count = state(0)
  return <div>{count.value}</div>
}

// Output — emitted by compiler
function MyComponent() {
  const count = state(0)
  return h('div', null, compute(() => count.value))
}
```

## Behaviour
- `h(tag, props, ...children)` creates a real `HTMLElement` or `SVGElement` directly via `document.createElement`
- Static string/number children are set as `textContent` directly
- `compute()` children subscribe to their result and update only the relevant text node or attribute in place
- Component functions run exactly once — there is no re-render cycle; reactivity is handled by signals within the output DOM
- Attribute props are set via `element.setAttribute` or direct property assignment where appropriate (e.g., `className`, `style`)
- Dynamic attribute expressions are also wrapped in `compute()` by the compiler

## Compiler Transforms
1. JSX child expression `{expr}` → `compute(() => expr)` when the expression contains a signal read
2. Direct conditional `{condition && <El/>}` → `compute(() => condition && <El/>)` scoped to nearest parent HTML element
3. `jsxImportSource` in `tsconfig.json` → `fast` so `h` and `Fragment` are auto-imported

## Constraints
- No virtual DOM diffing — DOM mutations are surgical and targeted
- Component functions are never called more than once per mount
- Compiler is a Babel/SWC plugin or Bun macro — transforms happen at build time
- SSR mode: `h()` produces HTML string segments instead of DOM nodes

## Relationships
- compute() from PRD-03 is the core primitive used for all reactive expressions
- Control flow components (PRD-05) handle conditional/list rendering; compiler routes `<Show>`, `<For>`, `<Switch>` to them
- DOM Event System (PRD-06) handles event prop attachment; compiler routes `onClick` etc. to event delegation
