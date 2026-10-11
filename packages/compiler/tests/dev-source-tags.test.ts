import { describe, expect, it } from "bun:test";

import { stripServerExports, transform } from "../src/index";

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

  it("reaches through a <Show> root to its first host child and its fallback", () => {
    const src = `export function S(p) { return <Show when={p.on} fallback={<em>off</em>}><div>on</div></Show>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<div data-fast-src="m.tsx:1" data-fast-c="m.tsx#S">`);
    expect(code).toContain(`<em data-fast-src="m.tsx:1" data-fast-c="m.tsx#S">`);
    expect(componentTags(code)).toEqual(["m.tsx#S", "m.tsx#S"]);
  });

  it("reaches through a <For> root to the host root of its row callback", () => {
    const src = `export function F(p) { return <For each={p.items}>{(i) => <li><b>{i}</b></li>}</For>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<li data-fast-src="m.tsx:1" data-fast-c="m.tsx#F">`);
    expect(componentTags(code)).toEqual(["m.tsx#F"]);
  });

  it("reaches through nested wrapper components", () => {
    const src = `export function W() { return <Card><Suspense><section><p/></section></Suspense></Card>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<section data-fast-src="m.tsx:1" data-fast-c="m.tsx#W">`);
    expect(componentTags(code)).toEqual(["m.tsx#W"]);
  });

  it("reaches through a fragment whose first element is a wrapper", () => {
    const src = `export function G() { return <><Show when={1}><h2>a</h2></Show><p>b</p></>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<h2 data-fast-src="m.tsx:1" data-fast-c="m.tsx#G">`);
    expect(componentTags(code)).toEqual(["m.tsx#G"]);
  });

  it("reaches every <Match> of a <Switch> root, and a Show render callback", () => {
    const src = [
      `export function M(p) {`,
      `  return (`,
      `    <Switch fallback={<p>none</p>}>`,
      `      <Match when={p.a}><h1>a</h1></Match>`,
      `      <Match when={p.b}>{(v) => <h2>{v}</h2>}</Match>`,
      `    </Switch>`,
      `  );`,
      `}`,
    ].join("\n");
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<p data-fast-src="m.tsx:3" data-fast-c="m.tsx#M">`);
    expect(code).toContain(`<h1 data-fast-src="m.tsx:4" data-fast-c="m.tsx#M">`);
    expect(code).toContain(`<h2 data-fast-src="m.tsx:5" data-fast-c="m.tsx#M">`);
    expect(componentTags(code)).toEqual(["m.tsx#M", "m.tsx#M", "m.tsx#M"]);
  });

  it("reaches through && and an arrow component's expression body", () => {
    const src = `export const A = (p) => <Show when={1}>{p.on && <b>on</b>}</Show>;`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<b data-fast-src="m.tsx:1" data-fast-c="m.tsx#A">`);
  });

  it("does not tag a JSX constant in the body, only what reaches the return", () => {
    const src = `export function C() { const icon = <svg/>; return <button>{icon}</button>; }`;
    const { code } = transform("m.tsx", src, DEV);
    expect(code).toContain(`<svg data-fast-src="m.tsx:1"/>`);
    expect(code).toContain(`<button data-fast-src="m.tsx:1" data-fast-c="m.tsx#C">`);
    expect(componentTags(code)).toEqual(["m.tsx#C"]);
  });

  it("tags nothing when no host element is reachable in this file", () => {
    const a = transform("m.tsx", `export function A() { return <Inner/>; }`, DEV).code;
    const b = transform(
      "m.tsx",
      `export function B() { return <Show when={1}><Inner/></Show>; }`,
      DEV,
    ).code;
    const c = transform("m.tsx", `export function C() { const x = <i/>; return x; }`, DEV).code;
    expect(a).not.toContain("data-fast-c");
    expect(b).not.toContain("data-fast-c");
    expect(c).not.toContain("data-fast-c");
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

// ---------------------------------------------------------------------------
// Task 1: the browser and SSR agree on lines when handlers are stripped
// ---------------------------------------------------------------------------
describe("transform() - lines survive stripServerExports", () => {
  // The browser compiles the page after its GET/POST exports are stripped; dev
  // SSR compiles the raw file. Both must name the line in the original file.
  const page = [
    `export function GET() {`, // 1
    `  return Response.json({ ok: true });`, // 2
    `}`, // 3
    `export const POST = async (req) => {`, // 4
    `  return new Response(await req.text());`, // 5
    `};`, // 6
    `export const title = "x", PUT = () => null;`, // 7
    `export default function Page(props) {`, // 8
    `  return (`, // 9
    `    <ul>`, // 10
    `      <For each={props.items}>{(i) => <li>{i}</li>}</For>`, // 11
    `    </ul>`, // 12
    `  );`, // 13
    `}`, // 14
  ].join("\n");

  it("keeps the stripped source's line count", () => {
    const { code, stripped } = stripServerExports("pages/page.tsx", page);
    expect(stripped).toEqual(["GET", "POST", "PUT"]);
    expect(code.split("\n").length).toBe(page.split("\n").length);
  });

  it("gives the SSR and the browser compile identical data-fast-src values", () => {
    const ssr = transform("pages/page.tsx", page, DEV).code;
    const stripped = stripServerExports("pages/page.tsx", page).code;
    const client = transform("pages/page.tsx", stripped, DEV).code;
    expect(srcTags(client)).toEqual(srcTags(ssr));
    expect(srcTags(ssr)).toEqual(["pages/page.tsx:10", "pages/page.tsx:11"]);
  });
});
