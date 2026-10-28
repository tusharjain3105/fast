import { describe, expect, it } from "bun:test";

import * as core from "../../core/src/dom/escape";
import * as compiler from "../src/escape";

// @fast/compiler keeps its own copy of the runtime's escapers so it installs
// without @fast/core. Static markup it precomputes must escape exactly as the
// runtime escapes at render time, so the copy has to stay identical.

// ---------------------------------------------------------------------------
// Task 3: the compiler's escapers are core's
// ---------------------------------------------------------------------------

describe("escapeHtml() / escapeAttr() - compiler copy matches core", () => {
  it("has the same source", () => {
    expect(compiler.escapeHtml.toString()).toBe(core.escapeHtml.toString());
    expect(compiler.escapeAttr.toString()).toBe(core.escapeAttr.toString());
  });

  it("gives the same output", () => {
    const samples = ["", "plain", "a & b", "<i>", '"q"', "'s'", "&amp;", "café < & >"];
    for (const sample of samples) {
      expect(compiler.escapeHtml(sample)).toBe(core.escapeHtml(sample));
      expect(compiler.escapeAttr(sample)).toBe(core.escapeAttr(sample));
    }
  });
});
