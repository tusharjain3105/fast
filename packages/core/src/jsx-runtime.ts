// Fast JSX runtime — used when TypeScript's `jsxImportSource` is set to "@fast/core".
// TypeScript's react-jsx transform compiles:
//   <div>hello</div>            → jsx('div', { children: 'hello' })
//   <div>a{s.value}b</div>      → jsxs('div', { children: ['a', compute(() => s.value), 'b'] })
//
// After our compiler transform (PRD-04), all reactive expressions are already
// wrapped in compute() before reaching the jsx-runtime.

import { Fragment, h } from "./dom/h";

export { Fragment };

type Props = Record<string, unknown> & { children?: unknown };
type Tag = string | ((props: Record<string, unknown>) => Node);

// jsx — used by TS for elements with zero or one child
export function jsx(type: Tag, { children, ...props }: Props): Node {
  console.log(`[jsx] tag=${type}`);
  if (children === undefined) return h(type, props as Record<string, unknown>);
  return h(type, props as Record<string, unknown>, children as never);
}

// jsxs — used by TS for elements with multiple children (children is an array)
export function jsxs(type: Tag, { children, ...props }: Props): Node {
  console.log(`[jsxs] tag=${type}`);
  const kids = Array.isArray(children) ? children : [children];
  return h(type, props as Record<string, unknown>, ...(kids as never[]));
}

// jsxDEV — development mode alias (same behaviour as jsxs)
export const jsxDEV = jsxs;

// ---------------------------------------------------------------------------
// TypeScript JSX type declarations
// ---------------------------------------------------------------------------

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    type Element = Node;

    interface ElementClass {
      // Component functions return Node — no class component model
    }

    interface ElementChildrenAttribute {
      children: Record<string, never>;
    }

    // All HTML intrinsic elements accept any props at the type level.
    // Fine-grained attribute types can be added per-element if needed.
    interface IntrinsicElements {
      [tag: string]: Record<string, unknown>;
    }
  }
}
