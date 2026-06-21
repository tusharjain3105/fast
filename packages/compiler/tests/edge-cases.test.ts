import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// Compiler edge cases — patterns that may silently break reactivity
//
// Each describe block targets a specific expression form that requires the
// compiler to correctly detect and rewrite reactive identifiers. A failure
// means the generated code is NOT reactive: the JSX expression renders once
// at mount and never updates.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Function calls containing reactive args
// ---------------------------------------------------------------------------
describe("compiler edge-cases — function call with reactive argument", () => {
  it("{fn(name)} wraps and rewrites name to name.value", () => {
    // greet(name) passes the signal object, not its value.
    // Expected: compute(() => greet(name.value))
    const src = `
      const name = state("John");
      function Foo() { return <p>{greet(name)}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => greet(name.value))");
  });

  it("{fn(a, b)} where both args are reactive each get .value", () => {
    const src = `
      const first = state("John");
      const last = state("Doe");
      function Foo() { return <p>{fullName(first, last)}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => fullName(first.value, last.value))");
  });

  it("{fn(name)} where name is NOT reactive is NOT wrapped", () => {
    const src = `
      const name = "John";
      function Foo() { return <p>{greet(name)}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });
});

// ---------------------------------------------------------------------------
// Method calls on reactive identifiers
// ---------------------------------------------------------------------------
describe("compiler edge-cases — method call on reactive identifier", () => {
  it("{name.toUpperCase()} wraps and rewrites to name.value.toUpperCase()", () => {
    // Without rewrite: name.toUpperCase() calls .toUpperCase() on the signal
    // object itself (returns undefined), not on the string value.
    const src = `
      const name = state("John");
      function Foo() { return <p>{name.toUpperCase()}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => name.value.toUpperCase())");
  });

  it("{count.toString()} wraps and rewrites to count.value.toString()", () => {
    const src = `
      const count = state(0);
      function Foo() { return <span>{count.toString()}</span>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => count.value.toString())");
  });
});

// ---------------------------------------------------------------------------
// Template literal with reactive identifiers
// ---------------------------------------------------------------------------
describe("compiler edge-cases — template literal with reactive identifier", () => {
  // oxlint-disable-next-line no-template-curly-in-string -- test pattern
  it("{`Hello ${name}!`} wraps and rewrites name to name.value", () => {
    const src = `
      const name = state("John");
      function Foo() { return <p>{\`Hello \${name}!\`}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    // oxlint-disable-next-line no-template-curly-in-string -- test pattern
    expect(code).toContain("compute(() => `Hello ${name.value}!`)");
  });

  // oxlint-disable-next-line no-template-curly-in-string -- test pattern
  it("{`${a} + ${b} = ${sum}`} rewrites all three reactive identifiers", () => {
    const src = `
      const a = state(1);
      const b = state(2);
      const sum = compute(() => a.value + b.value);
      function Foo() { return <p>{\`\${a} + \${b} = \${sum}\`}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("a.value");
    expect(code).toContain("b.value");
    expect(code).toContain("sum.value");
    // oxlint-disable-next-line no-template-curly-in-string -- test pattern
    expect(code).toContain("compute(() => `${a.value} + ${b.value} = ${sum.value}`)");
  });
});

// ---------------------------------------------------------------------------
// Reactive identifier in ternary / logical branches
// ---------------------------------------------------------------------------
describe("compiler edge-cases — reactive identifier in conditional branch", () => {
  it("{flag ? name : 'guest'} rewrites name and wraps", () => {
    const src = `
      const name = state("John");
      function Foo() { return <p>{flag ? name : "guest"}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => flag ? name.value : "guest")');
  });

  it("{isLoggedIn && name} rewrites name in logical right operand", () => {
    const src = `
      const name = state("John");
      function Foo() { return <p>{isLoggedIn && name}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => isLoggedIn && name.value)");
  });

  it("{count > 0 ? count : 0} rewrites count in both test and consequent", () => {
    const src = `
      const count = state(0);
      function Foo() { return <div>{count > 0 ? count : 0}</div>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => count.value > 0 ? count.value : 0)");
  });
});

// ---------------------------------------------------------------------------
// Variable shadowing — local binding with same name as reactive state
// ---------------------------------------------------------------------------
describe("compiler edge-cases — variable shadowing", () => {
  it("reactive identifier NOT in JSXExpressionContainer is never rewritten", () => {
    // The reactive `name` at file scope must not cause rewrites outside JSX.
    // This is guaranteed because the transform only touches JSXExpressionContainers.
    const src = `
      const name = state("John");
      function Foo() {
        const doubled = name.value + name.value;
        return <p>{doubled}</p>;
      }
    `;
    const { code } = transform("test.tsx", src);
    // doubled is not reactive (plain string), so no wrapping
    expect(code).not.toContain("doubled.value");
    // The name.value expressions outside JSX are untouched
    expect(code).toContain("const doubled = name.value + name.value;");
  });

  it("variable named 'compute' (from state) throws a compile-time error", () => {
    // Using 'compute' as a variable name would make generated compute(() => ...)
    // calls invoke the state object as a function — a silent crash.
    // The compiler must fail loudly instead.
    const src = `
      const compute = state(0);
      function Foo() { return <p>{compute}</p>; }
    `;
    expect(() => transform("test.tsx", src)).toThrow("shadows the built-in compute() function");
  });

  it("variable named 'compute' (from store) throws a compile-time error", () => {
    const src = `
      const compute = store({ count: 0 });
      function Foo() { return <p>{compute.count}</p>; }
    `;
    expect(() => transform("test.tsx", src)).toThrow("shadows the built-in compute() function");
  });

  it("function parameter with same name as state var — compiler cannot detect scope", () => {
    // Known limitation: the compiler performs a file-level scan for state()/compute()
    // declarations. It does not track lexical scope. A function parameter named
    // identically to a state variable will be incorrectly rewritten.
    //
    // This test documents the CURRENT behavior (over-eager rewrite).
    // A future scope-aware pass would fix this.
    const src = `
      const name = state("outer");
      function Foo({ name }: { name: string }) {
        return <p>{name}</p>;
      }
    `;
    const { code } = transform("test.tsx", src);
    // Current behavior: name is rewritten even though it is a param here.
    // This is a known limitation — document it explicitly.
    expect(code).toContain("name.value");
  });
});

// ---------------------------------------------------------------------------
// Already-correct .value accesses — must not double-rewrite
// ---------------------------------------------------------------------------
describe("compiler edge-cases — no double-rewrite on .value access", () => {
  it("{name.value} where name is declared as state is not rewritten to name.value.value", () => {
    const src = `
      const name = state("John");
      function Foo() { return <p>{name.value}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("name.value.value");
    expect(code).toContain("compute(() => name.value)");
  });

  it("mix of .value and bare in same expression uses .value correctly for both", () => {
    const src = `
      const a = state(1);
      const b = state(2);
      function Foo() { return <p>{a.value + b}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    // a already has .value, b needs .value added
    expect(code).toContain("a.value + b.value");
    expect(code).not.toContain("a.value.value");
  });
});

// ---------------------------------------------------------------------------
// Reactive identifier in JSX attribute (not just children)
// ---------------------------------------------------------------------------
describe("compiler edge-cases — JSX attribute expressions", () => {
  it("{fn(count)} in attribute is wrapped", () => {
    const src = `
      const count = state(0);
      function Foo() { return <input maxLength={String(count)} />; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => String(count.value))");
  });

  it("multiple reactive attributes on same element each wrapped independently", () => {
    const src = `
      const disabled = state(false);
      const label = state("Click");
      function Foo() { return <button disabled={disabled} aria-label={label}>go</button>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => disabled.value)");
    expect(code).toContain("compute(() => label.value)");
  });
});

// ---------------------------------------------------------------------------
// Non-reactive expressions that must NOT be wrapped
// ---------------------------------------------------------------------------
describe("compiler edge-cases — no spurious wrapping", () => {
  it("{items.length} on plain array is never wrapped", () => {
    const src = `function Foo() { return <div>{items.length}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("{Math.random()} is never wrapped", () => {
    const src = `function Foo() { return <div>{Math.random()}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("{fn(x)} where x is non-reactive is never wrapped", () => {
    const src = `
      const x = "hello";
      function Foo() { return <div>{fn(x)}</div>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("{42 + 1} is never wrapped", () => {
    const src = `function Foo() { return <div>{42 + 1}</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });
});
