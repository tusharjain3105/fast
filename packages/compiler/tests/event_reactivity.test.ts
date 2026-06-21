import { describe, expect, test } from "bun:test";

import { transform } from "../src/index";

describe("TDD — event handlers and reactivity", () => {
  test("does NOT wrap onClick handler in compute() even if it has .value", () => {
    const source = `
      const count = state(0);
      const el = <button onClick={() => count.value++}>Click</button>;
    `;
    const result = transform("test.tsx", source);
    // console.log(result.code);
    // It should be wrapped in IIFE for event routing, but NOT compute()
    expect(result.code).not.toContain("compute(");
    expect(result.code).toContain("count.value++");
  });

  test("does NOT wrap onInput handler in compute() even if it has bare signal", () => {
    const source = `
      const name = state("");
      const el = <input onInput={(e) => name.value = e.target.value} />;
    `;
    const result = transform("test.tsx", source);
    expect(result.code).not.toContain("onInput={compute(");
  });
});
