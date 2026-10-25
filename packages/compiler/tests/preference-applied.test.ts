import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// PRD-144: preference(name).applied is a reactive read, as .value is, so markup that shows
// it updates after hydration and when the OS setting changes.

function page(jsx: string): string {
  return transform(
    "page.tsx",
    `import { preference } from "@fast/core";
export default function P() { const theme = preference("theme"); return ${jsx}; }`,
  ).code;
}

// ---------------------------------------------------------------------------
// Task 3: .applied in markup
// ---------------------------------------------------------------------------

describe("transform(): .applied is a reactive read", () => {
  it("{theme.applied} as text is wrapped in compute(), as {theme.value} is", () => {
    expect(page(`<p>{theme.value}</p>`)).toContain("compute(() => theme.value)");
    expect(page(`<p>{theme.applied}</p>`)).toContain("compute(() => theme.applied)");
  });

  it("in an attribute and an expression", () => {
    expect(page(`<p data-theme={theme.applied}>x</p>`)).toContain("compute(() => theme.applied)");
    expect(page(`<p>{theme.applied === "dark" ? "Dark" : "Light"}</p>`)).toContain(
      'compute(() => theme.applied === "dark" ? "Dark" : "Light")',
    );
  });
});
