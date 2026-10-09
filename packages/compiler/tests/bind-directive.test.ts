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
