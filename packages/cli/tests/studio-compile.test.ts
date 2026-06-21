import { describe, expect, it } from "bun:test";

import { injectFastImports } from "../src/studio/compile";

// ---------------------------------------------------------------------------
// Task 4: Studio client compilation — import injection
// ---------------------------------------------------------------------------
describe("injectFastImports() — transpiler import re-injection", () => {
  it("injects the JSX dev-runtime import for a mangled jsxDEV reference", () => {
    const js = "const a = jsxDEV_7x81h0kn('div', {});";
    const out = injectFastImports(js);
    expect(out).toContain('import { jsxDEV as jsxDEV_7x81h0kn } from "@fast/core/jsx-dev-runtime"');
  });

  it("injects the Fragment import for a mangled Fragment reference", () => {
    const js = "const a = jsxDEV_1(Fragment_8vg9, {});";
    const out = injectFastImports(js);
    expect(out).toContain('import { Fragment as Fragment_8vg9 } from "@fast/core/jsx-dev-runtime"');
  });

  it("injects compiler reactivity helpers that are called but not imported", () => {
    const js = "const t = compute(() => 1); registerEvent(el, 'click', fn);";
    const out = injectFastImports(js);
    expect(out).toContain('import { compute, registerEvent } from "@fast/core"');
  });

  it("does not double-inject a symbol that is already imported", () => {
    const js = 'import { compute } from "@fast/core";\nconst t = compute(() => 1);';
    const out = injectFastImports(js);
    expect(out.match(/import \{ compute/g)).toHaveLength(1);
  });

  it("leaves plain JS without Fast references untouched", () => {
    const js = "const x = 1 + 2;";
    expect(injectFastImports(js)).toBe(js);
  });
});
