import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD-59 Task 2: bind:value= and bind:checked= are the only two way positions
// ---------------------------------------------------------------------------

const PRELUDE = `
  const name = state("");
  const done = state(false);
  const total = compute(() => 1);
  const f = form({ fields: { name: { value: "" }, address: { city: { value: "" } } } });
  const s = store({ name: "", todos: [{ done: false }] });
  const q = query(() => fetch("/x"));
`;

function compile(jsx: string): string {
  return transform("test.tsx", `${PRELUDE}\nfunction Foo(props) { return ${jsx}; }`).code;
}

function storeBox(expr: string): string {
  return `{ get value() { return ${expr} }, set value(v) { ${expr} = v } }`;
}

describe("transform() - plain value= is one way", () => {
  it("value={name} compiles to a one way compute() again", () => {
    expect(compile(`<input value={name} />`)).toContain("value={compute(() => name.value)}");
  });

  it("value={name} and value={name.value} compile to the same read", () => {
    const bare = compile(`<input value={name} />`).replace("name.value", "X");
    const read = compile(`<input value={name.value} />`).replace("name.value", "X");
    expect(bare).toEqual(read);
  });

  it("checked={done} compiles to a one way compute()", () => {
    expect(compile(`<input type="checkbox" checked={done} />`)).toContain(
      "checked={compute(() => done.value)}",
    );
  });

  it("value={f.name} is a one way read of the field", () => {
    expect(compile(`<input value={f.name} />`)).toContain("value={compute(() => f.name)}");
  });

  it("checked={todo.done} on a <For> item stays one way", () => {
    const code = compile(
      `<For each={s.todos}>{(todo) => <input type="checkbox" checked={todo.done} />}</For>`,
    );
    expect(code).toContain("checked={compute(() => todo.done)}");
  });
});

describe("transform() - bind: sources that pass through", () => {
  it("bind:value={name} passes the signal through unwrapped", () => {
    const code = compile(`<input bind:value={name} />`);
    expect(code).toContain("bind:value={name}");
    expect(code).not.toContain("compute(() => name");
  });

  it("bind:checked={done} passes the signal through unwrapped", () => {
    const code = compile(`<input type="checkbox" bind:checked={done} />`);
    expect(code).toContain("bind:checked={done}");
    expect(code).not.toContain("compute(() => done");
  });

  it("bind:value={f.name} passes the form field through unwrapped", () => {
    expect(compile(`<input bind:value={f.name} />`)).toContain("bind:value={f.name}");
  });

  it("a nested form field passes through", () => {
    expect(compile(`<input bind:value={f.address.city} />`)).toContain(
      "bind:value={f.address.city}",
    );
  });

  it("bind:checked on a form field passes through", () => {
    expect(compile(`<input type="checkbox" bind:checked={f.name} />`)).toContain(
      "bind:checked={f.name}",
    );
  });

  it("bind: works on textarea and select", () => {
    expect(compile(`<textarea bind:value={name} />`)).toContain("bind:value={name}");
    expect(compile(`<select bind:value={name}></select>`)).toContain("bind:value={name}");
  });
});

describe("transform() - bind: on a store member emits an accessor box", () => {
  it("bind:value={s.name} becomes a get/set box over the member", () => {
    const code = compile(`<input bind:value={s.name} />`);
    expect(code).toContain(`bind:value={${storeBox("s.name")}}`);
    expect(code).not.toContain("compute(() => s.name");
  });

  it("bind:checked on a <For> item member becomes a box", () => {
    const code = compile(
      `<For each={s.todos}>{(todo) => <input type="checkbox" bind:checked={todo.done} />}</For>`,
    );
    expect(code).toContain(`bind:checked={${storeBox("todo.done")}}`);
  });

  it("a computed member keeps its index expression", () => {
    const code = compile(`<input type="checkbox" bind:checked={s.todos[0].done} />`);
    expect(code).toContain(`bind:checked={${storeBox("s.todos[0].done")}}`);
  });

  it("the emitted box is plain JavaScript that reads and writes the member", () => {
    const target = { name: "Ada" };
    const box = new Function("s", `return ${storeBox("s.name")};`)(target) as { value: string };
    expect(box.value).toBe("Ada");
    box.value = "Grace";
    expect(target.name).toBe("Grace");
  });
});

describe("transform() - bind: rejects every other source at compile time", () => {
  const rejected: [string, string][] = [
    ["a compute() identifier", `<input bind:value={total} />`],
    ["a trailing .value read", `<input bind:value={name.value} />`],
    ["a form field .value read", `<input bind:value={f.name.value} />`],
    ["a string literal", `<input bind:value={"x"} />`],
    ["a string attribute", `<input bind:value="x" />`],
    ["a call", `<input bind:value={name.peek()} />`],
    ["an operator", `<input bind:value={name + "!"} />`],
    ["a conditional", `<input bind:value={done ? name : name} />`],
    ["an untracked identifier", `<input bind:value={props.x} />`],
    ["a bare store", `<input bind:value={s} />`],
    ["a bare form", `<input bind:value={f} />`],
    ["a query member", `<input bind:value={q.data} />`],
    ["an inline compute()", `<input bind:value={compute(() => name.value)} />`],
  ];

  for (const [label, jsx] of rejected) {
    it(`${label} is a compile error naming the file and line`, () => {
      expect(() => compile(jsx)).toThrow(/test\.tsx:9:\d+.*bind:value/);
    });
  }

  it("an unknown bind: name is a compile error", () => {
    expect(() => compile(`<input bind:title={name} />`)).toThrow(/test\.tsx:9:\d+.*bind:title/);
  });

  it("bind:checked on a non-input element is a compile error", () => {
    expect(() => compile(`<select bind:checked={done}></select>`)).toThrow(
      /test\.tsx:9:\d+.*bind:checked/,
    );
  });

  it("bind:value on an element that has no value is a compile error", () => {
    expect(() => compile(`<div bind:value={name} />`)).toThrow(/test\.tsx:9:\d+.*<div>/);
  });

  it("bind: on a component is a compile error", () => {
    expect(() => compile(`<Field bind:value={name} />`)).toThrow(/test\.tsx:9:\d+.*component/);
  });

  it("the error message lists the accepted sources", () => {
    expect(() => compile(`<input bind:value={total} />`)).toThrow(/state\(\).*form\(\).*store\(\)/);
  });
});

// ---------------------------------------------------------------------------
// PRD-112 Task 1: bind: on an imported reactive compiles to a runtime binding
// ---------------------------------------------------------------------------

const IMPORTS = `import { globalStore } from "../stores/global.store";
import { query as searchText } from "./state";
import * as stores from "./stores";
import signup from "./signup";
`;

function compileImported(jsx: string): string {
  return transform(
    "routes/page.tsx",
    `${IMPORTS}${PRELUDE}\nfunction Foo(props) { return ${jsx}; }`,
  ).code;
}

describe("transform() - bind: on an imported root", () => {
  it("an imported store member becomes a runtime binding with its location", () => {
    const code = compileImported(`<input bind:value={globalStore.search} />`);
    expect(code).toContain(
      `bind:value={_bindSource("routes/page.tsx:13:37", "bind:value", () => globalStore.search, (v) => { globalStore.search = v }, () => globalStore)}`,
    );
  });

  it("an imported state identifier becomes a runtime binding with no setter", () => {
    const code = compileImported(`<input bind:value={searchText} />`);
    expect(code).toContain(
      `bind:value={_bindSource("routes/page.tsx:13:37", "bind:value", () => searchText)}`,
    );
    expect(code).not.toContain("searchText.value");
  });

  it("an imported form field becomes a runtime binding", () => {
    const code = compileImported(`<input type="checkbox" bind:checked={signup.terms} />`);
    expect(code).toContain(
      `bind:checked={_bindSource("routes/page.tsx:13:53", "bind:checked", () => signup.terms, (v) => { signup.terms = v }, () => signup)}`,
    );
  });

  it("a store reached through a namespace import keeps its whole chain", () => {
    const code = compileImported(`<input bind:value={stores.globalStore.items[0].name} />`);
    expect(code).toContain(
      `() => stores.globalStore.items[0].name, (v) => { stores.globalStore.items[0].name = v }, () => stores.globalStore.items[0])`,
    );
  });

  it("imports _bindSource from @fast/core", () => {
    const code = compileImported(`<input bind:value={globalStore.search} />`);
    expect(code).toMatch(/import \{[^}]*_bindSource[^}]*\} from "@fast\/core"/);
  });

  it("adds _bindSource to an existing @fast/core import", () => {
    const code = transform(
      "page.tsx",
      `import { state } from "@fast/core";\nimport { s } from "./s";\nfunction Foo() { return <input bind:value={s.x} />; }`,
    ).code;
    expect(code).toMatch(/import \{ state\s*, _bindSource\s*\} from "@fast\/core"/);
    expect(code.match(/from "@fast\/core"/g)).toHaveLength(1);
  });

  it("adds to a multi-line @fast/core import that ends in a trailing comma (PRD-125)", () => {
    const code = transform(
      "page.tsx",
      `import {\n  state,\n  type LayoutProps,\n} from "@fast/core";\nimport { s } from "./s";\nfunction Foo() { return <input bind:value={s.x} />; }`,
    ).code;
    expect(code).not.toMatch(/,\s*,/);
    expect(() => new Bun.Transpiler({ loader: "tsx" }).transformSync(code)).not.toThrow();
    expect(code).toMatch(/import \{[^}]*_bindSource[^}]*\} from "@fast\/core"/);
  });

  it("an expression that is not a member chain is still a compile error", () => {
    expect(() => compileImported(`<input bind:value={globalStore.search + "!"} />`)).toThrow(
      /routes\/page\.tsx:13:\d+.*bind:value/,
    );
    expect(() => compileImported(`<input bind:value={globalStore.read()} />`)).toThrow(
      /bind:value needs/,
    );
  });

  it("the emitted call evaluates: its getter reads and its setter writes the member", () => {
    const code = compileImported(`<input bind:value={globalStore.search} />`);
    const start = code.indexOf("_bindSource(");
    const call = code.slice(start, code.indexOf(")} />", start) + 1);
    const target = { search: "a" };
    const fakeBindSource = (
      _at: string,
      _key: string,
      read: () => unknown,
      write: (v: unknown) => void,
      owner: () => unknown,
    ): { value: unknown; owner: unknown } => ({
      owner: owner(),
      get value() {
        return read();
      },
      set value(v: unknown) {
        write(v);
      },
    });
    const box = new Function("_bindSource", "globalStore", `return ${call};`)(
      fakeBindSource,
      target,
    ) as { value: string };
    expect(box.value).toBe("a");
    box.value = "b";
    expect(target.search).toBe("b");
    expect((box as unknown as { owner: unknown }).owner).toBe(target);
  });
});

describe("transform() - bind: on a local source is unchanged", () => {
  it("local sources compile byte-identically whether or not the file imports", () => {
    const body = `function Foo(props) { return <div><input bind:value={name} /><input bind:value={f.name} /><input bind:value={s.name} /></div>; }`;
    const without = transform("t.tsx", `${PRELUDE}\n${body}`).code;
    const withImport = transform("t.tsx", `import { other } from "./o";\n${PRELUDE}\n${body}`).code;
    expect(withImport).toBe(`import { other } from "./o";\n${without}`);
    expect(without).not.toContain("_bindSource");
  });

  it("a local declaration shadowing an import keeps the local rule", () => {
    expect(() =>
      transform(
        "t.tsx",
        `import { total } from "./x";\nfunction Foo() { const total = compute(() => 1); return <input bind:value={total} />; }`,
      ),
    ).toThrow(/bind:value needs/);
  });
});

// ---------------------------------------------------------------------------
// PRD-132 Task 3: a searchParam() is a signal, so bind: takes it as it takes a state()
// ---------------------------------------------------------------------------

describe("transform() - searchParam() sources", () => {
  function compileWith(decl: string, jsx: string): string {
    return transform("test.tsx", `${decl}\nfunction Foo() { return ${jsx}; }`).code;
  }

  it("bind:value={q} passes a searchParam() through unwrapped", () => {
    const code = compileWith(`const q = searchParam("q");`, `<input bind:value={q} />`);
    expect(code).toContain("bind:value={q}");
    expect(code).not.toContain("compute(() => q");
  });

  it("bind:value passes a searchParam.array() through to a multiple select", () => {
    const code = compileWith(
      `const tags = searchParam.array("tag");`,
      `<select multiple bind:value={tags}><option>a</option></select>`,
    );
    expect(code).toContain("bind:value={tags}");
  });

  it("{q} in JSX reads q.value like a state()", () => {
    const code = compileWith(`const q = searchParam("q");`, `<p>{q}</p>`);
    expect(code).toContain("q.value");
  });

  it("{tags} from searchParam.array() reads tags.value", () => {
    const code = compileWith(`const tags = searchParam.array("tag");`, `<p>{tags.length}</p>`);
    expect(code).toContain("tags.value.length");
  });
  // PRD-135 Task 3: href is a method of the param, not of its value.
  it("{page.href(n)} calls href on the param and stays reactive", () => {
    const code = compileWith(
      `const page = searchParam("page", { default: 1 });`,
      `<a href={page.href(page + 1)}>next</a>`,
    );
    expect(code).toContain("href={compute(() => page.href(page.value + 1))}");
  });

  it("{tags.href([...])} on a searchParam.array() calls href on the param", () => {
    const code = compileWith(
      `const tags = searchParam.array("tag");`,
      `<a href={tags.href([])}>x</a>`,
    );
    expect(code).toContain("compute(() => tags.href([]))");
  });

  it("a state() value's href is still read through .value", () => {
    const code = compileWith(`const link = state({ href: "/" });`, `<a href={link.href}>x</a>`);
    expect(code).toContain("link.value.href");
  });

  it("{link.href} on a param reads the value's href field, not the method", () => {
    const code = compileWith(
      `const link = searchParam("link", searchParam.json(linkSchema));`,
      `<a href={link.href}>x</a>`,
    );
    expect(code).toContain("link.value.href");
  });

  it("{page.href(2)} stays a call on the param", () => {
    const code = compileWith(
      `const page = searchParam("page", { default: 1 });`,
      `<a href={page.href(2)}>x</a>`,
    );
    expect(code).toContain("page.href(2)");
    expect(code).not.toContain("page.value.href");
  });

  it("searchParam.href([page, n]) passes each pair's param, reading the values", () => {
    const code = compileWith(
      `const page = searchParam("page", { default: 1 });\nconst q = searchParam("q", { default: "" });`,
      `<a href={searchParam.href([q, ""], [page, page + 1])}>x</a>`,
    );
    expect(code).toContain(`compute(() => searchParam.href([q, ""], [page, page.value + 1]))`);
  });
});
