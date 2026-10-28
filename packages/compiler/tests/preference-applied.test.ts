import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// PRD-144: preference(name).applied is a reactive read, as .value is, so markup that shows
// it updates after hydration and when the OS setting changes. Only on a preference: an
// .applied anywhere else is plain data.

function page(jsx: string): string {
  return transform(
    "page.tsx",
    `import { preference, state } from "@fast/core";
export default function P(props) {
  const theme = preference("theme");
  const count = state({ applied: 1 });
  const coupon = props.coupon;
  return ${jsx};
}`,
  ).code;
}

// ---------------------------------------------------------------------------
// Task 3: .applied in markup
// ---------------------------------------------------------------------------

describe("transform(): .applied on a preference is a reactive read", () => {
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

  it("straight off a preference(...) call", () => {
    expect(page(`<p>{preference("theme").applied}</p>`)).toContain(
      'compute(() => preference("theme").applied)',
    );
  });

  it("is not rewritten to .value.applied", () => {
    expect(page(`<p>{theme.applied}</p>`)).not.toContain("theme.value.applied");
  });
});

describe("transform(): .applied elsewhere is plain data", () => {
  it("text, an attribute and a method call on it", () => {
    expect(page(`<p>{coupon.applied}</p>`)).toContain("<p>{coupon.applied}</p>");
    expect(page(`<Coupon applied={coupon.applied} />`)).toContain("applied={coupon.applied}");
    expect(page(`<p>{coupon.applied.toFixed(2)}</p>`)).toContain(
      "<p>{coupon.applied.toFixed(2)}</p>",
    );
    expect(page(`<p>{coupon.applied}</p>`)).not.toContain("compute(");
  });

  it("a .map item's .applied", () => {
    const code = page(`<ul>{props.items.map((item) => <li>{item.applied}</li>)}</ul>`);
    expect(code).toContain("<li>{item.applied}</li>");
  });

  it("a signal's .applied still reads through .value", () => {
    expect(page(`<p>{count.applied}</p>`)).toContain("compute(() => count.value.applied)");
  });
});
