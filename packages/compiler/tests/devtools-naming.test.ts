import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD-29 Task 3: dev-only devtools naming pass
// ---------------------------------------------------------------------------
describe("transform() — devtools naming (dev only)", () => {
  it("wraps state/store/compute/query declarations with __fastDevName when devtools is on", () => {
    const src = [
      `const count = state(0);`,
      `const user = store({ name: "ada" });`,
      `const doubled = compute(() => count.value * 2);`,
      `const data = query(() => fetch("/x").then(r => r.json()));`,
    ].join("\n");

    const { code } = transform("file.tsx", src, { devtools: true });

    expect(code).toContain(`(__fastDevName("count"), state(0))`);
    expect(code).toContain(`(__fastDevName("user"), store(`);
    expect(code).toContain(`(__fastDevName("doubled"), compute(`);
    expect(code).toContain(`(__fastDevName("data"), query(`);
    // The helper import is injected from @fast/core.
    expect(code).toMatch(/import\s*\{[^}]*__fastDevName[^}]*\}\s*from\s*["']@fast\/core["']/);
  });

  it("emits nothing extra in production (devtools off)", () => {
    const src = `const count = state(0);`;
    const { code } = transform("file.tsx", src);
    expect(code).not.toContain("__fastDevName");
    expect(code).toContain("const count = state(0);");
  });

  it("leaves non-reactive declarations untouched", () => {
    const src = `const total = sum(1, 2);`;
    const { code } = transform("file.tsx", src, { devtools: true });
    expect(code).not.toContain("__fastDevName");
  });
});
