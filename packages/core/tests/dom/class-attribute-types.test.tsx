import { describe, expect, it } from "bun:test";

import { compute } from "../../src/reactivity/compute";
import { state } from "../../src/reactivity/state";

// ---------------------------------------------------------------------------
// PRD-120: class is a declared JSX attribute, typed like className
// These functions are never rendered; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

function accepted(): unknown[] {
  const active = state(false);
  return [
    <div class="card" />,
    <div class={compute(() => (active.value ? "on" : "off"))} />,
    <div class="a" className="b" />,
    <svg class="icon" />,
    <path class={compute(() => "stroke")} />,
  ];
}

function rejected(): unknown[] {
  return [
    // @ts-expect-error - a number is not a class list
    <div class={1} />,
    // @ts-expect-error - a number is not a class list, on SVG either
    <svg class={1} />,
    // @ts-expect-error - a reactive number is not a class list
    <span class={compute(() => 1)} />,
  ];
}

describe("JSX types - class", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof accepted).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
