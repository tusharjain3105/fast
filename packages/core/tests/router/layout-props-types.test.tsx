import { describe, expect, it } from "bun:test";

import type { LayoutProps } from "../../src/index";

// ---------------------------------------------------------------------------
// PRD-121: LayoutProps types a layout's children
// These functions are never rendered; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

function Layout({ children }: LayoutProps): Node {
  const child: Node = children;
  return <main>{child}</main>;
}

function rejected(): unknown[] {
  return [
    // @ts-expect-error - children is required
    Layout({}),
    // @ts-expect-error - a string is not a Node
    Layout({ children: "text" }),
  ];
}

describe("LayoutProps - types", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof Layout).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
