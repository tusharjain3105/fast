import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// PRD-85 FR1: dev source tags. A DOM node says which file and line made it and,
// at an instance root, which component. Dev only: a build never carries them.

const DEV = { devtools: true } as const;

function srcTags(code: string): string[] {
  return Array.from(code.matchAll(/data-fast-src="([^"]+)"/g), (m) => m[1] as string);
}

function componentTags(code: string): string[] {
  return Array.from(code.matchAll(/data-fast-c="([^"]+)"/g), (m) => m[1] as string);
}

function idOf(code: string, component: string): string | undefined {
  return new RegExp(`${component}\\.__fastId\\s*=\\s*"([^"]+)"`).exec(code)?.[1];
}

// ---------------------------------------------------------------------------
// Task 1: data-fast-src on host elements
// ---------------------------------------------------------------------------
describe("transform() - data-fast-src", () => {
  it("tags every host element with file:line when devtools is on", () => {
    const src = [
      `export default function Page() {`,
      `  return (`,
      `    <ul>`,
      `      <li>one</li>`,
      `    </ul>`,
      `  );`,
      `}`,
    ].join("\n");
    const { code } = transform("pages/page.tsx", src, DEV);
    expect(srcTags(code)).toEqual(["pages/page.tsx:3", "pages/page.tsx:4"]);
  });

  it("emits no tags without devtools", () => {
    const src = `export default function Page() { return <div><p>x</p></div>; }`;
    const { code } = transform("pages/page.tsx", src);
    expect(code).not.toContain("data-fast-src");
    expect(code).not.toContain("data-fast-c");
  });

  it("puts each element on its own opening line across multi-line JSX", () => {
    const src = [
      `export function List(props) {`, // 1
      `  return (`, // 2
      `    <section`, // 3
      `      class="list"`, // 4
      `    >`, // 5
      `      <h2>Title</h2>`, // 6
      `      <For each={props.items}>`, // 7
      `        {(item) => (`, // 8
      `          <li`, // 9
      `            title={item.name}`, // 10
      `          >`, // 11
      `            <span>{item.name}</span>`, // 12
      `          </li>`, // 13
      `        )}`, // 14
      `      </For>`, // 15
      `      <input />`, // 16
      `    </section>`, // 17
      `  );`,
      `}`,
    ].join("\n");
    const { code } = transform("pages/list.tsx", src, DEV);
    expect(srcTags(code)).toEqual([
      "pages/list.tsx:3",
      "pages/list.tsx:6",
      "pages/list.tsx:9",
      "pages/list.tsx:12",
      "pages/list.tsx:16",
    ]);
  });

  it("leaves component elements and fragments untagged", () => {
    const src = `export function A() { return <><Card title="x" /><p>y</p></>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<Card title="x" />`);
    expect(srcTags(code)).toEqual(["m.tsx:1"]);
  });

  it("makes the file relative to the project root", () => {
    const src = `export default function Page() { return <main/>; }`;
    const { code } = transform("/work/app/pages/page.tsx", src, {
      devtools: true,
      root: "/work/app",
    });
    expect(srcTags(code)).toEqual(["pages/page.tsx:1"]);
  });

  it("tags nothing in a file outside the project root", () => {
    const src = `export function Widget() { return <div/>; }`;
    const { code } = transform("/elsewhere/widget.tsx", src, {
      devtools: true,
      root: "/work/app",
    });
    expect(code).not.toContain("data-fast-src");
    expect(code).not.toContain("data-fast-c");
  });

  it("keeps the element working with event props and modifiers", () => {
    const src = `export function B() { return <button onClick={() => go()} onDebouncedChange:300={f}>x</button>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(srcTags(code)).toEqual(["m.tsx:1"]);
    expect(code).toContain("registerDebouncedChange(__el, f, 300)");
  });
});

// ---------------------------------------------------------------------------
// Task 1: data-fast-c on each component instance root
// ---------------------------------------------------------------------------
describe("transform() - data-fast-c", () => {
  it("tags the root host element of each component with its id", () => {
    const src = [
      `function TodoItem(props) { return <li><span>{props.text}</span></li>; }`,
      `export default function Page() { return <ul><TodoItem text="a" /></ul>; }`,
    ].join("\n");
    const { code } = transform("pages/todos/page.tsx", src, DEV);
    expect(componentTags(code)).toEqual([
      "pages/todos/page.tsx#TodoItem",
      "pages/todos/page.tsx#Page",
    ]);
    expect(code).toContain(
      `<li data-fast-src="pages/todos/page.tsx:1" data-fast-c="pages/todos/page.tsx#TodoItem">`,
    );
  });

  it("uses the same id as __fastId", () => {
    const src = `export const Badge = () => <span>b</span>;`;
    const { code } = transform("/app/pages/badge.tsx", src, {
      devtools: true,
      hmr: true,
      root: "/app",
    });
    expect(idOf(code, "Badge")).toBe("pages/badge.tsx#Badge");
    expect(componentTags(code)).toEqual([idOf(code, "Badge") as string]);
  });

  it("tags only the first host element of a fragment root", () => {
    const src = `export function Pair() { return <><h1>a</h1><p>b</p></>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<h1 data-fast-src="m.tsx:1" data-fast-c="m.tsx#Pair">`);
    expect(componentTags(code)).toEqual(["m.tsx#Pair"]);
  });

  it("tags each branch a component can return", () => {
    const src = `export function Maybe(p) { if (p.ok) return <b>ok</b>; return p.x ? <i>x</i> : <u>u</u>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(componentTags(code)).toEqual(["m.tsx#Maybe", "m.tsx#Maybe", "m.tsx#Maybe"]);
  });

  it("does not tag rows rendered by a nested render function", () => {
    const src = `export function L(p) { return <ul><For each={p.items}>{(i) => <li>{i}</li>}</For></ul>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(componentTags(code)).toEqual(["m.tsx#L"]);
  });

  it("does not tag JSX outside a component", () => {
    const src = `const icon = <svg/>;\nfunction helper() { return <div/>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(srcTags(code)).toEqual(["m.tsx:1", "m.tsx:2"]);
    expect(code).not.toContain("data-fast-c");
  });
});

// ---------------------------------------------------------------------------
// Task 1: devtools names carry the owning component id
// ---------------------------------------------------------------------------
describe("transform() - devtools names carry the component id", () => {
  it("passes the component id with each signal name inside a component", () => {
    const src = [
      `export function Counter() {`,
      `  const count = state(0);`,
      `  const doubled = compute(() => count.value * 2);`,
      `  return <p>{count}</p>;`,
      `}`,
    ].join("\n");
    const { code } = transform("pages/page.tsx", src, DEV);
    expect(code).toContain(`(__fastDevName("count", "pages/page.tsx#Counter"), state(0))`);
    expect(code).toContain(`(__fastDevName("doubled", "pages/page.tsx#Counter"), compute(`);
  });

  it("names a module-level signal without a component", () => {
    const src = `const theme = state("light");\nexport function A() { return <p/>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`(__fastDevName("theme"), state("light"))`);
  });

  it("uses the root-relative id", () => {
    const src = `export function A() { const n = state(0); return <p/>; }`;
    const { code } = transform("/app/pages/a.tsx", src, { devtools: true, root: "/app" });
    expect(code).toContain(`__fastDevName("n", "pages/a.tsx#A")`);
  });
});
