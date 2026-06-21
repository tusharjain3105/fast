import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// Reactive identifier detection — bare state/compute vars in JSX
// ---------------------------------------------------------------------------
describe("transform() — bare reactive identifiers auto-get .value", () => {
  it("bare state() identifier is rewritten to ident.value and wrapped", () => {
    const src = `
      const name = state("John");
      function Greeting() { return <p>{name}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => name.value)");
  });

  it("bare compute() identifier is rewritten to ident.value and wrapped", () => {
    const src = `
      const full = compute(() => first.value + " " + last.value);
      function Greeting() { return <p>{full}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => full.value)");
  });

  it("bare identifier NOT from state/compute is NOT wrapped", () => {
    const src = `
      const label = "hello";
      function Foo() { return <p>{label}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("reactive identifier already using .value is not double-rewritten", () => {
    const src = `
      const count = state(0);
      function Foo() { return <div>{count.value}</div>; }
    `;
    const { code } = transform("test.tsx", src);
    // Must wrap in compute but must NOT produce count.value.value
    expect(code).toContain("compute(() => count.value)");
    expect(code).not.toContain("count.value.value");
  });

  it("multiple bare reactive identifiers in one expression each get .value", () => {
    const src = `
      const first = state("John");
      const last = state("Doe");
      function Greeting() { return <p>{first + " " + last}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => first.value + " " + last.value)');
  });

  it("mix of bare reactive and non-reactive identifiers in expression", () => {
    const src = `
      const name = state("John");
      const separator = " ";
      function Foo() { return <p>{name + separator}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    // name gets .value, separator does not
    expect(code).toContain("name.value");
    expect(code).not.toContain("separator.value");
  });

  it("bare reactive identifier in JSX attribute gets .value and wrapped", () => {
    const src = `
      const disabled = state(false);
      function Foo() { return <button disabled={disabled}>click</button>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => disabled.value)");
  });
});

// ---------------------------------------------------------------------------
// Task 3: Compiler transform — signal reads in JSX child expressions
// ---------------------------------------------------------------------------
describe("transform() — wrap signal reads in compute()", () => {
  it("wraps {signal.value} in compute(() => ...)", () => {
    const src = `function Foo() { return <div>{count.value}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => count.value)");
  });

  it("wraps expression containing .value in compute()", () => {
    const src = `function Foo() { return <div>{count.value + 1}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => count.value + 1)");
  });

  it("wraps deeply nested .value access (user.address.city.value)", () => {
    const src = `function Foo() { return <div>{user.address.city.value}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => user.address.city.value)");
  });

  it("wraps template literal containing .value", () => {
    // oxlint-disable-next-line no-template-curly-in-string -- test pattern
    const src = "function Foo() { return <div>{`Hello ${name.value}!`}</div>; }";
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(");
  });

  it("does NOT wrap static string literals", () => {
    const src = `function Foo() { return <div>{"hello"}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("does NOT wrap static number literals", () => {
    const src = `function Foo() { return <div>{42}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("does NOT wrap expressions without .value (plain object property)", () => {
    // items.length on a plain array — no signal read
    const src = `function Foo() { return <div>{items.length}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("does NOT double-wrap already-wrapped compute() calls", () => {
    const src = `function Foo() { return <div>{compute(() => count.value)}</div>; }`;
    const { code } = transform("test.tsx", src);
    // Should appear exactly once, not nested
    const matches = code.match(/compute\(/g) ?? [];
    expect(matches).toHaveLength(1);
  });

  it("wraps .value in JSX attribute expressions", () => {
    const src = `function Foo() { return <input disabled={form.disabled.value} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => form.disabled.value)");
  });

  it("wraps multiple independent expressions in the same element", () => {
    const src = `function Foo() { return <div><span>{a.value}</span><span>{b.value}</span></div>; }`;
    const { code } = transform("test.tsx", src);
    const matches = code.match(/compute\(\(\) =>/g) ?? [];
    expect(matches).toHaveLength(2);
  });

  it("sets hasComputeWraps=true when wraps occurred", () => {
    const { hasComputeWraps } = transform(
      "test.tsx",
      `function Foo() { return <div>{s.value}</div>; }`,
    );
    expect(hasComputeWraps).toBe(true);
  });

  it("sets hasComputeWraps=false when no wraps needed", () => {
    const { hasComputeWraps } = transform(
      "test.tsx",
      `function Foo() { return <div>static</div>; }`,
    );
    expect(hasComputeWraps).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 4: Compiler transform — conditional rendering in compute()
// ---------------------------------------------------------------------------
describe("transform() — wrap JSX conditionals in compute()", () => {
  it("wraps {cond && <El/>} in compute()", () => {
    const src = `function Foo() { return <div>{visible && <span>hi</span>}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => visible && <span>hi</span>)");
  });

  it("wraps {cond ? <A/> : <B/>} in compute()", () => {
    const src = `function Foo() { return <div>{flag ? <A /> : <B />}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => flag ? <A /> : <B />)");
  });

  it("wraps {cond ? <A/> : null} in compute()", () => {
    const src = `function Foo() { return <div>{ok ? <A /> : null}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => ok ? <A /> : null)");
  });

  it("wraps {cond ? 'A' : 'B'} in compute() even without JSX elements inside", () => {
    const src = `function Foo() { return <div>{themeStore.dark ? "Light" : "Dark"}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => themeStore.dark ? "Light" : "Dark")');
  });

  it("wraps {cond && 'A'} in compute() even without JSX elements inside", () => {
    const src = `function Foo() { return <div>{flag && "A"}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => flag && "A")');
  });

  it("does NOT wrap bare JSX element in expression container", () => {
    // {<Show>...</Show>} — control flow component, no wrapping needed
    const src = `function Foo() { return <div>{<Show when={true}><p>hi</p></Show>}</div>; }`;
    const { code } = transform("test.tsx", src);
    // The Show component itself should not be wrapped in compute()
    expect(code).not.toContain("compute(() => <Show");
  });

  it("wraps conditional with .value condition in compute()", () => {
    const src = `function Foo() { return <div>{visible.value && <span>hi</span>}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => visible.value && <span>hi</span>)");
  });

  it("preserves source structure outside JSX expressions", () => {
    const src = `
function Foo() {
  const x = count.value; // not inside JSX — never touched
  return <div>{count.value}</div>;
}`;
    const { code } = transform("test.tsx", src);
    // The assignment outside JSX is untouched
    expect(code).toContain("const x = count.value;");
    // The one inside JSX is wrapped
    expect(code).toContain("compute(() => count.value)");
  });
});

// ---------------------------------------------------------------------------
// Auto-import injection — compute import is always present in transformed output
// ---------------------------------------------------------------------------
describe("transform() — auto-injects compute import when wraps are added", () => {
  it("injects import when compute wraps are added and no import exists", () => {
    const src = `function Foo() { return <div>{count.value}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('import { compute } from "@fast/core"');
  });

  it("does NOT inject duplicate import when compute is already imported", () => {
    const src = `
      import { compute } from "@fast/core";
      function Foo() { return <div>{count.value}</div>; }
    `;
    const { code } = transform("test.tsx", src);
    const matches = code.match(/import \{ compute \} from "@fast\/core"/g) ?? [];
    expect(matches).toHaveLength(1);
  });

  it("does NOT inject import when compute is imported alongside other symbols", () => {
    const src = `
      import { state, compute } from "@fast/core";
      function Foo() { return <div>{count.value}</div>; }
    `;
    const { code } = transform("test.tsx", src);
    // Only one import line for @fast/core should contain compute
    const lines = code.split("\n").filter((l) => l.includes("compute") && l.includes("@fast/core"));
    expect(lines).toHaveLength(1);
  });

  it("does NOT inject import when no compute wraps are needed", () => {
    const src = `function Foo() { return <div>static</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("import { compute }");
  });
});
