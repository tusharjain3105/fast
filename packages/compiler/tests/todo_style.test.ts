import { describe, expect, test } from "bun:test";

import { transform } from "../src/index";

describe("Todo Example — style reactivity", () => {
  test("wraps style object containing .value and local map variable", () => {
    const source = `
      const filter = state("all");
      const f = "all";
      const el = (
        <button
          style={{
            background: filter.value === f ? "#1e293b" : "transparent",
            color: filter.value === f ? "#e2e8f0" : "#64748b",
          }}
        >
          All
        </button>
      );
    `;
    const result = transform("test.tsx", source);
    expect(result.code).toContain("style={compute(() => ({");
    expect(result.hasComputeWraps).toBe(true);
  });
});
