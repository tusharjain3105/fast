import { describe, expect, it } from "bun:test";

import { compute } from "../../src/reactivity/compute";
import { state } from "../../src/reactivity/state";

// ---------------------------------------------------------------------------
// PRD-133: data-* takes string, number or boolean on every element; activeClass on <a>.
// These functions are never rendered; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

function accepted(): unknown[] {
  const open = state(false);
  return [
    <a href="/x" class="text-sm data-[active=true]:underline" data-active={String(open.value)} />,
    <a href="/x" data-active={true} />,
    <a href="/x" data-active={compute(() => open.value)} />,
    <div data-state="open" data-count={3} data-open={false} />,
    <svg data-icon="x" />,
    <a href="/x" activeClass="underline" />,
    <a href="/x" activeClass={compute(() => (open.value ? "a" : "b"))} />,
    <a href="/x" aria-current={false} />,
  ];
}

function rejected(): unknown[] {
  return [
    // @ts-expect-error - activeClass is a class list
    <a href="/x" activeClass={1} />,
  ];
}

describe("JSX types - data-* and activeClass", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof accepted).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
