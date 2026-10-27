import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// Store reactivity — compiler wraps store property accesses in compute()
// without appending .value (unlike state/compute identifiers).
// ---------------------------------------------------------------------------

describe("transform(): store property access auto-wrapping", () => {
  it("{user.name} wraps in compute() without .value", () => {
    const src = `
      const user = store({ name: "Tushar" });
      function Foo() { return <p>{user.name}</p>; }
    `;
    const { code, hasComputeWraps } = transform("test.tsx", src);
    expect(code).toContain("compute(() => user.name)");
    expect(code).not.toContain("user.name.value");
    expect(hasComputeWraps).toBe(true);
  });

  it("{user.address.city} wraps nested store property access", () => {
    const src = `
      const user = store({ address: { city: "NYC" } });
      function Foo() { return <p>{user.address.city}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => user.address.city)");
    expect(code).not.toContain(".value");
  });

  it("{user.name + ' ' + user.email} wraps expression with multiple store accesses", () => {
    const src = `
      const user = store({ name: "Tushar", email: "test@example.com" });
      function Foo() { return <p>{user.name + " " + user.email}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => user.name + " " + user.email)');
    expect(code).not.toContain(".value");
  });

  it("event handler onClick={() => user.name} is NOT wrapped", () => {
    const src = `
      const user = store({ name: "Tushar" });
      function Foo() { return <button onClick={() => console.log(user.name)}>click</button>; }
    `;
    const { code } = transform("test.tsx", src);
    // The onClick handler should NOT be wrapped in compute()
    // Only JSXExpressionContainer children/attributes are wrapped
    expect(code).not.toContain("compute(() => console.log");
  });

  it("non-store object property is NOT wrapped", () => {
    const src = `
      const config = { theme: "dark" };
      function Foo() { return <p>{config.theme}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("compute(");
  });

  it("store property in JSX attribute is wrapped", () => {
    const src = `
      const user = store({ name: "Tushar" });
      function Foo() { return <input placeholder={user.name} />; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => user.name)");
  });

  it("template literal with store access is wrapped", () => {
    const src = `
      const user = store({ name: "Tushar" });
      function Foo() { return <p>{\`Hello \${user.name}!\`}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(");
    expect(code).toContain("user.name");
    expect(code).not.toContain(".value");
  });

  it("conditional with store access is wrapped", () => {
    const src = `
      const user = store({ isAdmin: false });
      function Foo() { return <div>{user.isAdmin && <span>Admin</span>}</div>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => user.isAdmin && <span>Admin</span>)");
  });

  it("ternary with store access is wrapped", () => {
    const src = `
      const user = store({ name: "Tushar" });
      function Foo() { return <p>{user.name ? user.name : "Guest"}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => user.name ? user.name : "Guest")');
  });
});

// ---------------------------------------------------------------------------
// Mixed state + store in same file
// ---------------------------------------------------------------------------
describe("transform(): mixed state and store identifiers", () => {
  it("state gets .value, store does not", () => {
    const src = `
      const count = state(0);
      const user = store({ name: "Tushar" });
      function Foo() { return <p>{count} - {user.name}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    // state identifier gets .value
    expect(code).toContain("compute(() => count.value)");
    // store property does NOT get .value
    expect(code).toContain("compute(() => user.name)");
    expect(code).not.toContain("user.name.value");
  });

  it("expression mixing state and store wraps both correctly", () => {
    const src = `
      const greeting = state("Hello");
      const user = store({ name: "Tushar" });
      function Foo() { return <p>{greeting + " " + user.name}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    // greeting (state) gets .value, user.name (store) does not
    expect(code).toContain('compute(() => greeting.value + " " + user.name)');
  });
});

// ---------------------------------------------------------------------------
// Store outside JSX — should NOT be affected
// ---------------------------------------------------------------------------
describe("transform(): store access outside JSX is untouched", () => {
  it("store property in variable assignment is not wrapped", () => {
    const src = `
      const user = store({ name: "Tushar" });
      function Foo() {
        const n = user.name;
        return <p>{n}</p>;
      }
    `;
    const { code } = transform("test.tsx", src);
    // The variable assignment should be untouched
    expect(code).toContain("const n = user.name;");
    // n is a plain string, not reactive, so the JSX expression is not wrapped
    expect(code).not.toContain("compute(() => n)");
  });
});

// ---------------------------------------------------------------------------
// PRD-150 task 2: a flow's handle is read through its members, like a store
// ---------------------------------------------------------------------------

describe("transform(): const run = flow.use() from a .flow module", () => {
  it("member reads of the handle are reactive: {run.state}, attributes and calls", () => {
    const src = `
      import { login } from "../flows/login.flow";
      function Login() {
        const run = login.use();
        return (
          <form action={run.event("submit")}>
            <p>{run.state}</p>
            <button disabled={run.pending}>Go</button>
          </form>
        );
      }
    `;
    const { code } = transform("login.tsx", src);
    expect(code).toContain("compute(() => run.state)");
    expect(code).toContain("compute(() => run.pending)");
    expect(code).toContain('compute(() => run.event("submit"))');
    expect(code).not.toContain("run.state.value");
  });

  it("an event handler calling run.send() is left as a function, not wrapped", () => {
    const src = `
      import { login } from "../flows/login.flow";
      function Login() {
        const run = login.use();
        return <button onClick={() => run.send("resend")}>Resend</button>;
      }
    `;
    const { code } = transform("login.tsx", src);
    expect(code).toContain('() => run.send("resend")');
    expect(code).not.toContain("compute(() => () =>");
    expect(code).not.toContain('compute(() => run.send("resend"))');
  });

  it("a .use() on an import from anywhere else is not a flow handle", () => {
    const src = `
      import { router } from "./router";
      function Page() {
        const r = router.use();
        return <p>{r.path}</p>;
      }
    `;
    const { code } = transform("page.tsx", src);
    expect(code).not.toContain("compute(() => r.path)");
  });
});
