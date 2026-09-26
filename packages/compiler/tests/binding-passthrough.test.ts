import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD-59 Task 2: value= and checked= pass a writable box through unwrapped
// ---------------------------------------------------------------------------

const PRELUDE = `
  const name = state("");
  const done = state(false);
  const total = compute(() => 1);
  const f = form({ fields: { name: { value: "" }, address: { city: { value: "" } } } });
  const s = store({ name: "" });
`;

function compile(jsx: string): string {
  return transform("test.tsx", `${PRELUDE}\nfunction Foo() { return ${jsx}; }`).code;
}

describe("transform() - value= passthrough", () => {
  it("value={name} and value={name.value} no longer compile to the same output", () => {
    const box = compile(`<input value={name} />`);
    const read = compile(`<input value={name.value} />`);
    expect(box).not.toEqual(read);
  });

  it("a bare signal identifier passes through unwrapped", () => {
    const code = compile(`<input value={name} />`);
    expect(code).toContain("value={name}");
    expect(code).not.toContain("compute(() => name");
  });

  it("a bare compute identifier passes through, so the runtime sees a Computed", () => {
    const code = compile(`<input value={total} />`);
    expect(code).toContain("value={total}");
  });

  it("a form field member passes through unwrapped", () => {
    const code = compile(`<input value={f.name} />`);
    expect(code).toContain("value={f.name}");
    expect(code).not.toContain("compute(() => f.name)");
  });

  it("a nested form field member passes through unwrapped", () => {
    const code = compile(`<input value={f.address.city} />`);
    expect(code).toContain("value={f.address.city}");
  });

  it("a trailing .value is still wrapped one way", () => {
    const code = compile(`<input value={f.name.value} />`);
    expect(code).toContain("value={compute(() => f.name.value)}");
  });

  it("a call is still wrapped", () => {
    const code = compile(`<input value={name.value.trim()} />`);
    expect(code).toContain("compute(() => name.value.trim())");
  });

  it("an expression with an operator is still wrapped and rewritten", () => {
    const code = compile(`<input value={name + "!"} />`);
    expect(code).toContain('compute(() => name.value + "!")');
  });

  it("a store member is still wrapped one way", () => {
    // PRD-59 open question: a store member is usually a primitive, and passing it
    // through would freeze today's one way binding. Kept wrapped until decided.
    const code = compile(`<input value={s.name} />`);
    expect(code).toContain("value={compute(() => s.name)}");
  });
});

describe("transform() - passthrough is limited to value= and checked= on elements", () => {
  it("checked={done} passes through", () => {
    const code = compile(`<input type="checkbox" checked={done} />`);
    expect(code).toContain("checked={done}");
    expect(code).not.toContain("compute(() => done");
  });

  it("checked={done.value} stays one way", () => {
    const code = compile(`<input type="checkbox" checked={done.value} />`);
    expect(code).toContain("checked={compute(() => done.value)}");
  });

  it("other attributes keep the old rewrite", () => {
    const code = compile(`<input title={name} />`);
    expect(code).toContain("title={compute(() => name.value)}");
  });

  it("value= on a component prop is untouched", () => {
    const code = compile(`<Field value={name} />`);
    expect(code).toContain("value={compute(() => name.value)}");
  });

  it("value= on a member-expression component is untouched", () => {
    const code = compile(`<ui.Field value={f.name} />`);
    expect(code).toContain("value={compute(() => f.name)}");
  });
});
