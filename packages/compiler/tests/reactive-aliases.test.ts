import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

const LOCALS = `import { compute, snapshot, state, store } from "@fast/core";
import { authStore } from "../stores/auth.store";
const count = state(0);
const sig = state({ a: { b: 1 } });
const total = compute(() => ({ n: 1 }));
const ui = store({ preset: { link: "/a", label: "A" }, list: ["x"] });
`;

function compile(body: string, jsx: string): string {
  return transform("page.tsx", `${LOCALS}export default function P() {\n${body}\nreturn ${jsx};\n}`)
    .code;
}

// ---------------------------------------------------------------------------
// PRD-124 FR1: an alias of a reactive member chain reads the chain
// ---------------------------------------------------------------------------

describe("transform() — reactive aliases in JSX", () => {
  it("an imported store chain alias reads through _readImported", () => {
    const code = compile(`const link = authStore.preset.link;`, `<a href={link}>x</a>`);
    expect(code).toContain("href={_readImported(() => authStore.preset.link)}");
  });

  it("a local store chain alias is wrapped in compute()", () => {
    const code = compile(`const link = ui.preset.link;`, `<a href={link}>{link}</a>`);
    expect(code).toContain("href={compute(() => ui.preset.link)}");
    expect(code).toContain(">{compute(() => ui.preset.link)}</a>");
  });

  it("a state().value chain alias is wrapped in compute()", () => {
    const code = compile(`const b = sig.value.a.b;`, `<p>{b}</p>`);
    expect(code).toContain("<p>{compute(() => sig.value.a.b)}</p>");
  });

  it("a bare state().value alias is wrapped in compute()", () => {
    const code = compile(`const n = count.value;`, `<p>{n}</p>`);
    expect(code).toContain("<p>{compute(() => count.value)}</p>");
  });

  it("a compute().value chain alias is wrapped in compute()", () => {
    const code = compile(`const n = total.value.n;`, `<p>{n}</p>`);
    expect(code).toContain("<p>{compute(() => total.value.n)}</p>");
  });

  it("an optional chain alias keeps its ?.", () => {
    const code = compile(`const link = authStore?.preset?.link;`, `<a href={link}>x</a>`);
    expect(code).toContain("href={_readImported(() => authStore?.preset?.link)}");
  });

  it("a literal computed key is kept", () => {
    const code = compile(`const first = ui.list[0];`, `<p>{first}</p>`);
    expect(code).toContain("<p>{compute(() => ui.list[0])}</p>");
  });

  it("a const identifier key is kept", () => {
    const code = compile(`const key = "link";\nconst v = ui.preset[key];`, `<p>{v}</p>`);
    expect(code).toContain("<p>{compute(() => ui.preset[key])}</p>");
  });

  it("an alias of an alias expands to the full chain", () => {
    const code = compile(`const preset = ui.preset;\nconst link = preset.link;`, `<p>{link}</p>`);
    expect(code).toContain("<p>{compute(() => ui.preset.link)}</p>");
  });

  it("an alias inside a larger expression is wrapped", () => {
    const code = compile(`const label = ui.preset.label;`, `<p>{\`Go \${label}\`}</p>`);
    expect(code).toContain(`<p>{compute(() => \`Go \${ui.preset.label}\`)}</p>`);
  });

  it("an arrow component body is aliased", () => {
    const code = transform(
      "page.tsx",
      `${LOCALS}export const Card = () => {\nconst link = ui.preset.link;\nreturn <a href={link}>x</a>;\n};`,
    ).code;
    expect(code).toContain("href={compute(() => ui.preset.link)}");
  });
});

// ---------------------------------------------------------------------------
// PRD-124 FR2: handlers and effects read the current value
// ---------------------------------------------------------------------------

describe("transform() — reactive aliases in handlers and effects", () => {
  it("an event handler reads the chain", () => {
    const code = compile(
      `const link = ui.preset.link;`,
      `<button onClick={() => console.log(link)}>x</button>`,
    );
    expect(code).toContain("onClick={() => console.log(ui.preset.link)}");
  });

  it("a nested function in the body reads the chain", () => {
    const code = compile(
      `const link = authStore.preset.link;\nfunction go() { return link; }`,
      `<p>x</p>`,
    );
    expect(code).toContain("function go() { return authStore.preset.link; }");
  });

  it("a compute() in the body reads the chain", () => {
    const code = compile(`const link = ui.preset.link;\nconst up = compute(() => link);`, `<p/>`);
    expect(code).toContain("compute(() => ui.preset.link)");
  });

  // The chain is not parenthesised: `(0, a.b)()` or `(a?.b).c` would hide the
  // reactive root from the wrapping passes.
  it("an alias called as a function is called on its owner", () => {
    const code = compile(`const run = ui.preset.run;`, `<button onClick={() => run()}>x</button>`);
    expect(code).toContain("onClick={() => ui.preset.run()}");
  });

  it("an optional alias read through a member joins the chain", () => {
    const code = compile(`const preset = authStore?.preset;`, `<p>{preset.link}</p>`);
    expect(code).toContain("<p>{_readImported(() => authStore?.preset.link)}</p>");
  });
});

// ---------------------------------------------------------------------------
// PRD-124: what is never rewritten
// ---------------------------------------------------------------------------

describe("transform() — reactive aliases leave non-reads alone", () => {
  it("the declaration itself is kept", () => {
    const code = compile(`const link = ui.preset.link;`, `<p>{link}</p>`);
    expect(code).toContain("const link = ui.preset.link;");
  });

  it("a property key and a member property are not rewritten", () => {
    const code = compile(`const link = ui.preset.link;`, `<p>{other.link}</p>`);
    expect(code).toContain("other.link");
    const obj = compile(`const link = ui.preset.link;\nconst o = { link: 1 };`, `<p/>`);
    expect(obj).toContain("const o = { link: 1 };");
  });

  it("a shorthand property expands to key and chain", () => {
    const code = compile(`const link = ui.preset.link;\nconst o = { link };`, `<p/>`);
    expect(code).toContain("const o = { link: ui.preset.link };");
  });

  it("a parameter with the same name shadows the alias", () => {
    const code = compile(`const link = ui.preset.link;\nconst f = (link) => link;`, `<p/>`);
    expect(code).toContain("const f = (link) => link;");
  });

  it("an inner declaration with the same name shadows the alias", () => {
    const code = compile(
      `const link = ui.preset.link;\nfunction f() { const link = 1; return link; }`,
      `<p/>`,
    );
    expect(code).toContain("function f() { const link = 1; return link; }");
  });

  it("a block-scoped declaration shadows only inside its block", () => {
    const code = compile(
      `const link = ui.preset.link;\nif (x) { let link = 2; use(link); }\nuse(link);`,
      `<p/>`,
    );
    expect(code).toContain("if (x) { let link = 2; use(link); }");
    expect(code).toContain("use(ui.preset.link);");
  });

  it("a shadowed root at the read site leaves the read alone", () => {
    const code = compile(`const link = ui.preset.link;\nconst f = (ui) => link;`, `<p/>`);
    expect(code).toContain("const f = (ui) => link;");
  });

  it("a key shadowed at one read site leaves the alias a snapshot everywhere", () => {
    const code = compile(
      `const k = "link";\nconst link = ui.preset[k];\nconst f = (k) => link;`,
      `<a href={link}>x</a>`,
    );
    expect(code).toContain("const f = (k) => link;");
    expect(code).toContain("href={link}");
  });

  it("an assignment to the alias is not rewritten", () => {
    const code = compile(`const link = ui.preset.link;\nfunction f() { link = "b"; }`, `<p/>`);
    expect(code).toContain(`link = "b";`);
  });
});

// ---------------------------------------------------------------------------
// PRD-124: destructuring
// ---------------------------------------------------------------------------

describe("transform() — reactive aliases from destructuring", () => {
  it("an object pattern on a chain aliases each name", () => {
    const code = compile(`const { link, label: name } = ui.preset;`, `<a href={link}>{name}</a>`);
    expect(code).toContain("href={compute(() => ui.preset.link)}");
    expect(code).toContain(">{compute(() => ui.preset.label)}</a>");
  });

  it("an object pattern on a store root aliases each name", () => {
    const code = compile(`const { preset } = ui;`, `<p>{preset.link}</p>`);
    expect(code).toContain("<p>{compute(() => ui.preset.link)}</p>");
  });

  it("a nested object pattern aliases the leaf", () => {
    const code = compile(`const { preset: { link } } = authStore;`, `<a href={link}>x</a>`);
    expect(code).toContain("href={_readImported(() => authStore.preset.link)}");
  });

  it("a default value leaves the whole pattern a snapshot", () => {
    const code = compile(`const { link = "/" } = ui.preset;`, `<a href={link}>x</a>`);
    expect(code).toContain("href={link}");
  });

  it("a rest element leaves the whole pattern a snapshot", () => {
    const code = compile(`const { link, ...rest } = ui.preset;`, `<a href={link}>x</a>`);
    expect(code).toContain("href={link}");
  });

  it("an array pattern is a snapshot", () => {
    const code = compile(`const [first] = ui.list;`, `<p>{first}</p>`);
    expect(code).toContain("<p>{first}</p>");
  });
});

// ---------------------------------------------------------------------------
// PRD-124 FR3 and FR4: snapshots and non-aliased code compile as before
// ---------------------------------------------------------------------------

describe("transform() — what is not an alias", () => {
  function unchanged(body: string, jsx: string): void {
    const code = compile(body, jsx);
    expect(code).toContain(body);
    expect(code).toContain(`<p>{v}</p>`);
  }

  it("snapshot() is a snapshot", () =>
    unchanged(`const v = snapshot(() => ui.preset.link);`, `<p>{v}</p>`));
  it("peek() is a snapshot", () => unchanged(`const v = count.peek();`, `<p>{v}</p>`));
  it("a let is a snapshot", () => unchanged(`let v = ui.preset.link;`, `<p>{v}</p>`));
  it("a call is not aliased", () => unchanged(`const v = ui.preset.link.trim();`, `<p>{v}</p>`));
  it("arithmetic is not aliased", () => unchanged(`const v = count.value + 1;`, `<p>{v}</p>`));
  it("a bare store is not aliased", () => unchanged(`const v = ui;`, `<p>{v}</p>`));
  it("a bare signal is not aliased", () => unchanged(`const v = count;`, `<p>{v}</p>`));
  it("a non-reactive root is not aliased", () =>
    unchanged(`const o = { a: 1 };\nconst v = o.a;`, `<p>{v}</p>`));
  it("props are not aliased", () => unchanged(`const v = props.title;`, `<p>{v}</p>`));
  it("a dynamic key is not aliased", () =>
    unchanged(`let k = "a";\nconst v = ui.preset[k];`, `<p>{v}</p>`));

  it("a module-level const is not aliased", () => {
    const code = transform(
      "page.tsx",
      `${LOCALS}const v = ui.preset.link;\nexport default function P() { return <p>{v}</p>; }`,
    ).code;
    expect(code).toContain("<p>{v}</p>");
  });

  it("a capitalised function with no markup is not a component", () => {
    const code = transform(
      "route.ts",
      `${LOCALS}export function POST() { const v = ui.preset.link; ui.preset.link = "b"; return v; }`,
    ).code;
    expect(code).toContain("return v;");
  });

  it("a handler that builds markup but does not return it is not a component", () => {
    const code = transform(
      "route.tsx",
      `${LOCALS}export async function Send() { const link = ui.p.link; const html = render(<Email />); return Response.json({ link }); }`,
    ).code;
    expect(code).toContain("Response.json({ link })");
  });

  it("a route handler export is never a component, even returning markup", () => {
    for (const name of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
      const code = transform(
        "route.tsx",
        `${LOCALS}export function ${name}() { const link = ui.p.link; return <a href={link} />; }`,
      ).code;
      expect(code).toContain("href={link}");
    }
  });

  it("markup returned from a nested function does not make a component", () => {
    const code = transform(
      "page.tsx",
      `${LOCALS}export function Build() { const link = ui.p.link; const f = () => <a />; return link; }`,
    ).code;
    expect(code).toContain("return link;");
  });

  it("a conditional, logical or `as` return of markup is a component", () => {
    const cases = [
      `return ok ? <a href={link} /> : null;`,
      `return ok && <a href={link} />;`,
      `return (<a href={link} />) as Node;`,
    ];
    for (const ret of cases) {
      const code = transform(
        "page.tsx",
        `${LOCALS}export function Card() { const link = ui.p.link; ${ret} }`,
      ).code;
      expect(code).toContain("href={compute(() => ui.p.link)}");
    }
  });

  it("a lowercase helper function is not a component", () => {
    const code = transform(
      "page.tsx",
      `${LOCALS}function helper() { const v = ui.preset.link; return v; }`,
    ).code;
    expect(code).toContain("return v;");
  });

  it("a file with no alias compiles byte for byte as before", () => {
    const source = `${LOCALS}export default function P() {\nconst v = count.peek();\nreturn <p>{ui.preset.link}{v}</p>;\n}`;
    const code = transform("page.tsx", source).code;
    expect(code).toContain("const v = count.peek();");
    expect(code).toContain("<p>{compute(() => ui.preset.link)}{v}</p>");
  });

  it("line numbers are preserved", () => {
    const code = compile(`const link =\n  ui.preset\n    .link;`, `(\n<a href={link}>x</a>\n)`);
    const source = `${LOCALS}export default function P() {\nconst link =\n  ui.preset\n    .link;\nreturn (\n<a href={link}>x</a>\n);\n}`;
    expect(code.split("\n").length).toBe(source.split("\n").length);
    expect(code).toContain("href={compute(() => ui.preset.link)}");
  });
});
