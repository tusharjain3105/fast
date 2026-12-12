import { describe, expect, it } from "bun:test";

import {
  classifyComponents,
  type ComponentClassification,
  type ComponentReason,
  type ImportResolution,
  type SourceFile,
} from "../src/index";

// PRD-166 task 1: a compile-time label per component, static or ships, with the first reason it
// ships. Classification only: no output code changes. Every unknown ships, because a wrong
// "ships" costs bytes and a wrong "static" breaks the page.

const EXTENSIONS = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"];

// A resolver over an in-memory app: relative imports and the "@/" alias are local, "virtual:"
// specifiers cannot be resolved, everything else is a package.
function resolverFor(files: Record<string, string>) {
  return (specifier: string, fromFile: string): ImportResolution => {
    if (specifier.startsWith("virtual:")) return { kind: "unresolved" };
    let base: string;
    if (specifier.startsWith("@/")) base = `/app/${specifier.slice(2)}`;
    else if (specifier.startsWith(".")) {
      const parts = fromFile.split("/").slice(0, -1);
      for (const segment of specifier.split("/")) {
        if (segment === "..") parts.pop();
        else if (segment !== ".") parts.push(segment);
      }
      base = parts.join("/");
    } else return { kind: "package" };
    for (const extension of EXTENSIONS) {
      if (`${base}${extension}` in files) return { kind: "local", file: `${base}${extension}` };
    }
    return { kind: "local", file: base };
  };
}

type Result = Map<string, ComponentClassification>;

function classify(files: Record<string, string>): Result {
  const sources: SourceFile[] = Object.entries(files).map(([file, source]) => ({ file, source }));
  const out: Result = new Map();
  for (const entry of classifyComponents(sources, resolverFor(files))) {
    out.set(`${entry.file.replace("/app/", "")}#${entry.name}`, entry);
  }
  return out;
}

function one(source: string, name = "C"): ComponentClassification {
  const found = classify({ "/app/c.tsx": source }).get(`c.tsx#${name}`);
  if (found === undefined) throw new Error(`no component ${name} classified`);
  return found;
}

function expectShips(source: string, reason: ComponentReason, name = "C"): void {
  const found = one(source, name);
  expect({ kind: found.kind, reason: found.reason }).toEqual({ kind: "ships", reason });
}

// ---------------------------------------------------------------------------
// Task 1: a pure component is static
// ---------------------------------------------------------------------------

describe("classifyComponents(): static components", () => {
  it("pure markup is static with reason pure", () => {
    const found = one(
      `export function C() { return <section class="card"><h1>Hi</h1></section>; }`,
    );
    expect(found).toMatchObject({ file: "/app/c.tsx", name: "C", kind: "static", reason: "pure" });
  });

  it("a function component and an arrow component are both classified", () => {
    const found = classify({
      "/app/c.tsx": `export function A() { return <p>a</p>; }
export const B = () => <p>b</p>;
const hidden = 1;`,
    });
    expect([...found.keys()]).toEqual(["c.tsx#A", "c.tsx#B"]);
  });

  it("a default export is classified under its own name, or default when anonymous", () => {
    const named = classify({ "/app/a.tsx": `export default function Page() { return <p>x</p>; }` });
    expect(named.get("a.tsx#Page")?.kind).toBe("static");
    const anonymous = classify({ "/app/a.tsx": `export default () => <p>x</p>;` });
    expect(anonymous.get("a.tsx#default")?.kind).toBe("static");
  });

  it("an HTTP method handler is not a component", () => {
    const found = classify({
      "/app/route.tsx": `export function GET() { return Response.json({}); }
export function POST() { return Response.json({}); }
export function Page() { return <p>x</p>; }`,
    });
    expect([...found.keys()]).toEqual(["route.tsx#Page"]);
  });

  it("plain logic, local helpers and constants keep a component static", () => {
    expect(
      one(`const FRUITS = ["a", "b"];
function label(n: number): string { return "n" + n; }
export function C() { const items = FRUITS.map((f) => <li>{label(1)}{f}</li>); return <ul>{items}</ul>; }`)
        .kind,
    ).toBe("static");
  });

  it("type-only imports and asset imports do not matter", () => {
    const found = classify({
      "/app/c.tsx": `import type { Props } from "./types";
import logo from "./logo.svg";
import "./c.css";
export function C(_p: Props) { return <img src={logo} alt="" />; }`,
    });
    expect(found.get("c.tsx#C")?.kind).toBe("static");
  });
});

// ---------------------------------------------------------------------------
// Task 1: each feature that forces ships
// ---------------------------------------------------------------------------

describe("classifyComponents(): features that force ships", () => {
  const cases: [string, string, ComponentReason][] = [
    ["state", `const n = state(0); return <p>{n}</p>;`, "state"],
    ["store", `const s = store({ a: 1 }); return <p>{s.a}</p>;`, "store"],
    ["compute", `const d = compute(() => 1); return <p>{d}</p>;`, "compute"],
    ["query", `const q = query("/api/x"); return <p>{q.data}</p>;`, "query"],
    ["form", `const f = form({ a: "" }); return <p>{f.a}</p>;`, "form"],
    ["channel", `const c = channel("x"); return <p>{c.status}</p>;`, "channel"],
    ["live", `const l = live("x"); return <p>{l.value}</p>;`, "live"],
    ["searchParam", `const p = searchParam("q"); return <p>{p}</p>;`, "searchParam"],
    ["onMount call", `onMount(() => {}); return <p>x</p>;`, "lifecycle"],
    ["preference read", `const t = preference("theme"); return <p>{t.applied}</p>;`, "preference"],
    ["handler", `return <button onClick={() => {}}>x</button>;`, "handler"],
    ["onMount prop", `return <p onMount={() => {}}>x</p>;`, "lifecycle"],
    ["onUnmount prop", `return <p onUnmount={() => {}}>x</p>;`, "lifecycle"],
    ["Show", `return <Show when={true}><p>x</p></Show>;`, "show"],
    ["For", `return <For each={[1]}>{(i) => <p>{i}</p>}</For>;`, "for"],
    ["Switch", `return <Switch><Match when={true}><p>x</p></Match></Switch>;`, "switch"],
    [
      "ErrorBoundary",
      `return <ErrorBoundary fallback={<p>e</p>}><p>x</p></ErrorBoundary>;`,
      "error-boundary",
    ],
    ["Dynamic", `return <Dynamic fallback={<p>l</p>}><p>x</p></Dynamic>;`, "dynamic"],
    ["Lazy", `return <Lazy component={() => import("./x")} fallback={<p>l</p>} />;`, "lazy"],
    ["reactive innerHTML", `return <div innerHTML={window.html}></div>;`, "inner-html"],
    ["ActiveLink activeClass", `return <a href="/x" activeClass="on">x</a>;`, "active-link"],
    ["ActiveLink component", `return <ActiveLink href="/x">x</ActiveLink>;`, "active-link"],
    ["ref", `return <p ref={(el) => el}>x</p>;`, "ref"],
    ["bind directive", `return <input bind:value={v} />;`, "directive"],
    ["lowercase onclick", `return <button onclick={() => 1}>x</button>;`, "handler"],
    ["lowercase onmount", `return <p onmount={() => 1}>x</p>;`, "lifecycle"],
    ["window call", `window.addEventListener("x", () => 1); return <p>x</p>;`, "side-effect"],
    [
      "window method",
      `const m = window.matchMedia("(a)"); return <p>{String(m)}</p>;`,
      "side-effect",
    ],
    ["document assignment", `document.title = "x"; return <p>x</p>;`, "side-effect"],
    ["document member update", `document.count++; return <p>x</p>;`, "side-effect"],
    ["document call", `document.querySelector("a"); return <p>x</p>;`, "side-effect"],
    ["setTimeout", `setTimeout(() => 1, 1); return <p>x</p>;`, "side-effect"],
    ["setInterval", `setInterval(() => 1, 1); return <p>x</p>;`, "side-effect"],
    ["requestAnimationFrame", `requestAnimationFrame(() => 1); return <p>x</p>;`, "side-effect"],
    ["addEventListener", `addEventListener("x", () => 1); return <p>x</p>;`, "side-effect"],
    ["localStorage write", `localStorage.setItem("a", "b"); return <p>x</p>;`, "side-effect"],
    ["children twice", `return <p>{children}{children}</p>;`, "children-misuse"],
    ["children map", `return <ul>{children.map((c) => <li>{c}</li>)}</ul>;`, "children-misuse"],
    ["children called", `return <p>{children()}</p>;`, "children-misuse"],
    ["children transformed", `return <p>{children ?? <b>none</b>}</p>;`, "children-misuse"],
    [
      "children in a callback",
      `return <ul>{[1, 2].map(() => <li>{children}</li>)}</ul>;`,
      "children-misuse",
    ],
    ["children as a plain attribute", `return <p class={children}>x</p>;`, "children-misuse"],
  ];

  for (const [label, body, reason] of cases) {
    it(`${label}: ships with reason ${reason}`, () => {
      expectShips(`export function C({ children }) { ${body} }`, reason);
    });
  }

  it("flow use() ships, through any reference to a .flow import", () => {
    const found = classify({
      "/app/login.flow.ts": `export const login = {};`,
      "/app/c.tsx": `import { login } from "./login.flow";
export function C() { const f = login.use(); return <p>{f.step}</p>; }`,
    });
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "flow" });
  });

  it("a constant innerHTML is not reactive", () => {
    expect(one(`export function C() { return <div innerHTML="<b>x</b>"></div>; }`).kind).toBe(
      "static",
    );
    expect(
      one(`export function C() { return <div innerHTML={trustedHtml("<b>x</b>")}></div>; }`).kind,
    ).toBe("static");
  });

  it("a state imported from @fast/core counts even when aliased", () => {
    expectShips(
      `import { state as s } from "@fast/core";
export function C() { const n = s(0); return <p>{n}</p>; }`,
      "state",
    );
  });

  it("the first reason wins, in source order", () => {
    expectShips(
      `export function C() { const a = store({}); const b = state(0); return <p onClick={() => b}>{a}</p>; }`,
      "store",
    );
  });

  it("an unknown @fast/core import ships as a framework import", () => {
    expectShips(
      `import { navigate } from "@fast/core";
export function C() { return <p>{String(navigate)}</p>; }`,
      "framework-import",
    );
  });
});

// ---------------------------------------------------------------------------
// Task 1: every unknown ships
// ---------------------------------------------------------------------------

describe("classifyComponents(): unknowns ship", () => {
  it("a dynamic import() ships", () => {
    expectShips(
      `export function C() { const m = import("./heavy"); return <p>{String(m)}</p>; }`,
      "dynamic-import",
    );
  });

  it("a spread of unknown props ships", () => {
    expectShips(`export function C(props) { return <p {...props}>x</p>; }`, "spread");
    expectShips(
      `import { Inner } from "ghost-lib"; export function C(props) { return <section {...props.attrs}>x</section>; }`,
      "spread",
    );
  });

  it("a spread of a constant object literal is fine", () => {
    expect(one(`export function C() { return <p {...{ id: "a" }}>x</p>; }`).kind).toBe("static");
  });

  it("a component reached through a variable ships", () => {
    const found = classify({
      "/app/ab.tsx": `export function A() { return <p>a</p>; }
export function B() { return <p>b</p>; }`,
      "/app/c.tsx": `import { A, B } from "./ab";
export function C() { const Tag = Math.random() > 0.5 ? A : B; return <Tag />; }`,
    });
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "variable-component" });
    expectShips(
      `export function C() { const m = { as: "p" }; return <m.as>x</m.as>; }`,
      "variable-component",
    );
  });

  it("a top-level variable that is not a function component ships its users", () => {
    expectShips(
      `const Styled = wrap("div");
export function C() { return <Styled>x</Styled>; }`,
      "variable-component",
    );
  });

  it("a package component ships", () => {
    expectShips(
      `import { Button } from "some-ui-lib";
export function C() { return <Button>x</Button>; }`,
      "package-component",
    );
  });

  it("a namespace-imported package component ships", () => {
    expectShips(
      `import * as UI from "some-ui-lib";
export function C() { return <UI.Button>x</UI.Button>; }`,
      "package-component",
    );
  });

  it("a package hook ships", () => {
    expectShips(
      `import { useThing } from "some-lib";
export function C() { const t = useThing(); return <p>{t}</p>; }`,
      "package-hook",
    );
  });

  it("a local import that cannot be resolved ships", () => {
    const found = classify({
      "/app/c.tsx": `import { Missing } from "./nowhere";
export function C() { return <Missing />; }`,
    });
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "unresolved-import" });
  });

  it("a hook imported from a file the resolver rejects ships", () => {
    const found = classify({
      "/app/c.tsx": `import { useCart } from "virtual:cart";
export function C() { const c = useCart(); return <p>{c}</p>; }`,
    });
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "unresolved-import" });
  });

  it("an unbound capitalised tag ships", () => {
    expectShips(`export function C() { return <Mystery />; }`, "variable-component");
  });
});

// ---------------------------------------------------------------------------
// Task 1: props
// ---------------------------------------------------------------------------

describe("classifyComponents(): props", () => {
  const price = `export function Price({ plan }) { return <b>{plan.price}</b>; }`;

  it("a read prop is static when every call site passes a constant", () => {
    const found = classify({
      "/app/price.tsx": price,
      "/app/page.tsx": `import { Price } from "./price";
export function A() { return <Price plan={{ price: 9 }} />; }
export function B() { return <Price plan={{ price: 12 }} />; }`,
    });
    expect(found.get("price.tsx#Price")).toMatchObject({ kind: "static", reason: "pure" });
  });

  it("one dynamic call site makes it ships with reason prop", () => {
    const found = classify({
      "/app/price.tsx": price,
      "/app/page.tsx": `import { Price } from "./price";
export function A() { return <Price plan={{ price: 9 }} />; }
export function B({ plan }) { return <Price plan={plan.next} />; }`,
    });
    expect(found.get("price.tsx#Price")).toMatchObject({ kind: "ships", reason: "prop" });
  });

  it("a component with no call site that reads a prop ships", () => {
    expectShips(price, "prop", "Price");
  });

  it("props the component does not read never block it", () => {
    const found = classify({
      "/app/badge.tsx": `export function Badge({ label }) { return <b>{label}</b>; }`,
      "/app/page.tsx": `import { Badge } from "./badge";
export function P({ n }) { return <p><Badge label="new" extra={n} /></p>; }`,
    });
    expect(found.get("badge.tsx#Badge")?.kind).toBe("static");
  });

  it("an omitted prop counts as constant", () => {
    const found = classify({
      "/app/badge.tsx": `export function Badge({ size = "md" }) { return <b class={size}>x</b>; }`,
      "/app/page.tsx": `import { Badge } from "./badge";
export function P() { return <Badge />; }`,
    });
    expect(found.get("badge.tsx#Badge")?.kind).toBe("static");
  });

  it("a forwarded prop never blocks: the wrapper stays static", () => {
    const found = classify({
      "/app/wrap.tsx": `import { Inner } from "./inner";
export function Wrap({ title }) { return <section><Inner title={title} /></section>; }`,
      "/app/inner.tsx": `export function Inner({ title }) { return <h2>{title}</h2>; }`,
      "/app/page.tsx": `import { Wrap } from "./wrap";
export function P() { return <Wrap title="Hello" />; }`,
    });
    expect(found.get("wrap.tsx#Wrap")?.kind).toBe("static");
    expect(found.get("inner.tsx#Inner")?.kind).toBe("static");
  });

  it("a forwarded prop is constant only if its source is: a dynamic source ships the reader and its parent", () => {
    const found = classify({
      "/app/wrap.tsx": `import { Inner } from "./inner";
export function Wrap({ title }) { return <section><Inner title={title} /></section>; }`,
      "/app/inner.tsx": `export function Inner({ title }) { return <h2>{title}</h2>; }`,
      "/app/page.tsx": `import { Wrap } from "./wrap";
export function P({ t }) { return <Wrap title={t} />; }`,
    });
    expect(found.get("inner.tsx#Inner")).toMatchObject({ kind: "ships", reason: "prop" });
    // Wrap renders Inner itself, so it cannot be a stub while Inner runs.
    expect(found.get("wrap.tsx#Wrap")).toMatchObject({ kind: "ships", reason: "child-ships" });
  });

  it("props.x forwarded through props is forwarded too", () => {
    const found = classify({
      "/app/wrap.tsx": `import { Inner } from "./inner";
export function Wrap(props) { return <Inner title={props.title} />; }`,
      "/app/inner.tsx": `export function Inner({ title }) { return <h2>{title}</h2>; }`,
      "/app/page.tsx": `import { Wrap } from "./wrap";
export function P() { return <Wrap title="x" />; }`,
    });
    expect(found.get("wrap.tsx#Wrap")?.kind).toBe("static");
    expect(found.get("inner.tsx#Inner")?.kind).toBe("static");
  });

  it("children never blocks, whatever the call site passes", () => {
    const found = classify({
      "/app/card.tsx": `export function Card({ children }) { return <section class="card">{children}</section>; }`,
      "/app/page.tsx": `import { Card } from "./card";
export function P({ items }) { return <Card>{items.length}</Card>; }`,
    });
    expect(found.get("card.tsx#Card")).toMatchObject({ kind: "static", reason: "pure" });
  });

  it("props.children is read like children", () => {
    const found = classify({
      "/app/card.tsx": `export function Card(props) { return <section>{props.children}</section>; }`,
      "/app/page.tsx": `import { Card } from "./card";
export function P({ n }) { return <Card>{n}</Card>; }`,
    });
    expect(found.get("card.tsx#Card")?.kind).toBe("static");
  });

  it("a component passed as a value has call sites the analysis cannot see", () => {
    const found = classify({
      "/app/price.tsx": price,
      "/app/page.tsx": `import { Price } from "./price";
export function P() { return <p>{[1].map(Price)}<Price plan={{ price: 1 }} /></p>; }`,
    });
    expect(found.get("price.tsx#Price")).toMatchObject({ kind: "ships", reason: "prop" });
  });

  it("props used as a value (not by member) is a read of every prop", () => {
    const found = classify({
      "/app/x.tsx": `export function X(props) { return <p>{String(props)}</p>; }`,
      "/app/page.tsx": `import { X } from "./x";
export function P({ n }) { return <X a={n} />; }`,
    });
    expect(found.get("x.tsx#X")).toMatchObject({ kind: "ships", reason: "prop" });
  });

  it("a call site that spreads unknown props blocks every read prop", () => {
    const found = classify({
      "/app/price.tsx": price,
      "/app/page.tsx": `import { Price } from "./price";
export function P(props) { return <Price {...props} />; }`,
    });
    expect(found.get("price.tsx#Price")).toMatchObject({ kind: "ships", reason: "prop" });
    expect(found.get("page.tsx#P")).toMatchObject({ kind: "ships", reason: "spread" });
  });
});

// ---------------------------------------------------------------------------
// Task 1: composition across components and files
// ---------------------------------------------------------------------------

describe("classifyComponents(): composition", () => {
  const card = `export function Card({ children }) { return <section class="card">{children}</section>; }`;
  const like = `import { state } from "@fast/core";
export function LikeButton() { const n = state(0); return <button onClick={() => n.value++}>{n}</button>; }`;

  it("a static wrapper stays static around a dynamic child", () => {
    const found = classify({
      "/app/card.tsx": card,
      "/app/like.tsx": like,
      "/app/page.tsx": `import { Card } from "./card";
import { LikeButton } from "./like";
export function Page() { return <Card><LikeButton /></Card>; }`,
    });
    expect(found.get("card.tsx#Card")).toMatchObject({ kind: "static", reason: "pure" });
    expect(found.get("like.tsx#LikeButton")).toMatchObject({ kind: "ships", reason: "state" });
    // The page renders the dynamic child itself, so the page ships.
    expect(found.get("page.tsx#Page")).toMatchObject({ kind: "ships", reason: "child-ships" });
  });

  it("a static component that renders another static component is static", () => {
    const found = classify({
      "/app/card.tsx": card,
      "/app/page.tsx": `import { Card } from "./card";
export function Page() { return <Card><p>hi</p></Card>; }`,
    });
    expect(found.get("page.tsx#Page")).toMatchObject({ kind: "static", reason: "pure" });
  });

  it("a ships child makes its parent ships, through several levels", () => {
    const found = classify({
      "/app/like.tsx": like,
      "/app/mid.tsx": `import { LikeButton } from "./like";
export function Mid() { return <div><LikeButton /></div>; }`,
      "/app/top.tsx": `import { Mid } from "./mid";
export function Top() { return <main><Mid /></main>; }`,
    });
    expect(found.get("mid.tsx#Mid")).toMatchObject({ kind: "ships", reason: "child-ships" });
    expect(found.get("top.tsx#Top")).toMatchObject({ kind: "ships", reason: "child-ships" });
    expect(found.get("top.tsx#Top")?.detail).toContain("Mid");
  });

  it("a direct reason wins over an inherited one", () => {
    const found = classify({
      "/app/like.tsx": like,
      "/app/top.tsx": `import { LikeButton } from "./like";
export function Top() { return <main><LikeButton /><p onClick={() => 1}>x</p></main>; }`,
    });
    expect(found.get("top.tsx#Top")).toMatchObject({ kind: "ships", reason: "handler" });
  });

  it("follows a barrel re-export, a star export, an alias and a namespace import", () => {
    const found = classify({
      "/app/ui/like.tsx": like,
      "/app/ui/card.tsx": card,
      "/app/ui/index.ts": `export { LikeButton as Like } from "./like";\nexport * from "./card";`,
      "/app/a.tsx": `import { Like } from "@/ui";
export function A() { return <Like />; }`,
      "/app/b.tsx": `import { Card } from "@/ui";
export function B() { return <Card><p>x</p></Card>; }`,
      "/app/c.tsx": `import * as UI from "./ui";
export function C() { return <UI.Like />; }`,
    });
    expect(found.get("a.tsx#A")).toMatchObject({ kind: "ships", reason: "child-ships" });
    expect(found.get("b.tsx#B")?.kind).toBe("static");
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "child-ships" });
  });

  it("a default import resolves to the default export", () => {
    const found = classify({
      "/app/like.tsx": like.replace("export function", "export default function"),
      "/app/a.tsx": `import Like from "./like";
export function A() { return <Like />; }`,
    });
    expect(found.get("a.tsx#A")?.kind).toBe("ships");
  });

  it("a helper imported from a local file that holds reactive state ships its users", () => {
    const found = classify({
      "/app/cart.ts": `import { store } from "@fast/core";
export const cart = store({ count: 0 });
export function total(): number { return cart.count; }`,
      "/app/format.ts": `export function money(n: number): string { return "$" + n; }`,
      "/app/a.tsx": `import { cart } from "./cart";
export function A() { return <p>{cart.count}</p>; }`,
      "/app/b.tsx": `import { total } from "./cart";
export function B() { return <p>{total()}</p>; }`,
      "/app/c.tsx": `import { money } from "./format";
export function C() { return <p>{money(1)}</p>; }`,
    });
    expect(found.get("a.tsx#A")).toMatchObject({ kind: "ships", reason: "reactive-expression" });
    expect(found.get("b.tsx#B")).toMatchObject({ kind: "ships", reason: "reactive-expression" });
    expect(found.get("c.tsx#C")?.kind).toBe("static");
  });

  it("a local helper that is itself unsafe, but not reactive, ships with helper-ships", () => {
    const found = classify({
      "/app/h.ts": `export function load() { return import("./big"); }`,
      "/app/a.tsx": `import { load } from "./h";
export function A() { return <p>{String(load())}</p>; }`,
    });
    expect(found.get("a.tsx#A")).toMatchObject({ kind: "ships", reason: "helper-ships" });
  });
});

// ---------------------------------------------------------------------------
// Task 1: recursion and cycles terminate
// ---------------------------------------------------------------------------

describe("classifyComponents(): recursion and cycles", () => {
  it("a component that renders itself terminates and stays static", () => {
    const found = classify({
      "/app/tree.tsx": `export function Tree() { return <ul><li><Tree /></li></ul>; }`,
    });
    expect(found.get("tree.tsx#Tree")?.kind).toBe("static");
  });

  it("mutually recursive components in one file terminate", () => {
    const found = classify({
      "/app/m.tsx": `export function A() { return <div><B /></div>; }
export function B() { return <div><A /></div>; }`,
    });
    expect(found.get("m.tsx#A")?.kind).toBe("static");
    expect(found.get("m.tsx#B")?.kind).toBe("static");
  });

  it("a cycle where one member ships makes the whole cycle ships", () => {
    const found = classify({
      "/app/m.tsx": `export function A() { return <div><B /></div>; }
export function B() { const n = state(0); return <div>{n}<A /></div>; }`,
    });
    expect(found.get("m.tsx#A")).toMatchObject({ kind: "ships", reason: "child-ships" });
    expect(found.get("m.tsx#B")).toMatchObject({ kind: "ships", reason: "state" });
  });

  it("a circular import between files terminates", () => {
    const found = classify({
      "/app/a.tsx": `import { B } from "./b";\nexport function A() { return <div><B /></div>; }`,
      "/app/b.tsx": `import { A } from "./a";\nexport function B() { return <div><A /></div>; }`,
    });
    expect(found.get("a.tsx#A")?.kind).toBe("static");
    expect(found.get("b.tsx#B")?.kind).toBe("static");
  });

  it("circular re-exports terminate and ship the importer", () => {
    const found = classify({
      "/app/x.ts": `export * from "./y";`,
      "/app/y.ts": `export * from "./x";`,
      "/app/c.tsx": `import { Nope } from "./x";\nexport function C() { return <Nope />; }`,
    });
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "unresolved-import" });
  });

  it("a prop forwarded round a cycle terminates", () => {
    const found = classify({
      "/app/m.tsx": `export function A({ t }) { return <B t={t} />; }
export function B({ t }) { return <p>{t}<A t={t} /></p>; }
export function Root() { return <A t="x" />; }`,
    });
    expect(found.get("m.tsx#A")?.kind).toBe("static");
    expect(found.get("m.tsx#B")?.kind).toBe("static");
  });

  it("a file that does not parse is treated as unresolved, not thrown", () => {
    const found = classify({
      "/app/bad.tsx": `export function Broken( { return <p>`,
      "/app/a.tsx": `import { Broken } from "./bad";\nexport function A() { return <Broken />; }`,
    });
    expect(found.get("a.tsx#A")).toMatchObject({ kind: "ships", reason: "unresolved-import" });
  });
});

// ---------------------------------------------------------------------------
// Task 1: the result shape
// ---------------------------------------------------------------------------

describe("classifyComponents(): result shape", () => {
  it("returns one entry per component in file then source order, with a detail for ships", () => {
    const result = classifyComponents(
      [
        { file: "/app/z.tsx", source: `export function Z() { return <p>z</p>; }` },
        {
          file: "/app/a.tsx",
          source: `export function A() { const n = state(0); return <p>{n}</p>; }`,
        },
      ],
      () => ({ kind: "package" }),
    );
    expect(result.map((entry) => `${entry.file}#${entry.name}`)).toEqual([
      "/app/z.tsx#Z",
      "/app/a.tsx#A",
    ]);
    expect(result[0]?.detail).toBeNull();
    expect(result[1]?.detail).toContain("state");
  });
});

// ---------------------------------------------------------------------------
// Review round: holes that made a component falsely static
// ---------------------------------------------------------------------------

describe("classifyComponents(): handlers in any case", () => {
  it("a string-valued onclick is plain markup, not an event", () => {
    expect(one(`export function C() { return <button onclick="go()">x</button>; }`).kind).toBe(
      "static",
    );
  });

  it("an on* attribute with modifier syntax is a handler", () => {
    expectShips(
      `export function C() { return <input onDebouncedChange:300={() => 1} />; }`,
      "handler",
    );
  });
});

describe("classifyComponents(): scope shadowing", () => {
  const icon = `export function Icon() { return <i>i</i>; }`;

  it("a prop that shadows an import and is rendered as a tag ships", () => {
    const found = classify({
      "/app/icon.tsx": icon,
      "/app/c.tsx": `import { Icon } from "./icon";
export function C({ Icon }) { return <Icon />; }`,
      "/app/page.tsx": `import { C } from "./c";
import { Stateful } from "./stateful";
export function P() { return <C Icon={Stateful} />; }`,
      "/app/stateful.tsx": `export function Stateful() { const n = state(0); return <b>{n}</b>; }`,
    });
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "variable-component" });
  });

  it("a local variable or inner function that shadows an import ships when rendered", () => {
    const found = classify({
      "/app/icon.tsx": icon,
      "/app/a.tsx": `import { Icon } from "./icon";
export function A() { const Icon = pick(); return <Icon />; }`,
      "/app/b.tsx": `import { Icon } from "./icon";
export function B() { function Icon() { return <i />; } return <Icon />; }`,
      "/app/c.tsx": `import { Icon } from "./icon";
export function C() { return [1].map((Icon) => <Icon />); }`,
    });
    for (const key of ["a.tsx#A", "b.tsx#B", "c.tsx#C"]) {
      expect(found.get(key)).toMatchObject({ kind: "ships", reason: "variable-component" });
    }
  });

  it("an unshadowed import still resolves", () => {
    const found = classify({
      "/app/icon.tsx": icon,
      "/app/c.tsx": `import { Icon } from "./icon";
export function C() { return <Icon />; }`,
    });
    expect(found.get("c.tsx#C")?.kind).toBe("static");
  });
});

describe("classifyComponents(): route pages and layouts have outside callers", () => {
  const page = `export default function Page({ params }) { return <p>{params.id}</p>; }`;

  it("a route page that reads a prop ships even with one constant call site", () => {
    const found = classify({
      "/app/routes/page.tsx": page,
      "/app/routes/other.tsx": `import Page from "./page";
export default function Other() { return <Page params={{ id: 1 }} />; }`,
    });
    expect(found.get("routes/page.tsx#Page")).toMatchObject({ kind: "ships", reason: "prop" });
  });

  it("a layout that reads a prop ships; one that only takes children stays static", () => {
    const found = classify({
      "/app/routes/_layout.tsx": `export default function Layout({ data }) { return <main>{data.title}</main>; }`,
      "/app/routes/a/_layout.tsx": `export default function Inner({ children }) { return <main>{children}</main>; }`,
    });
    expect(found.get("routes/_layout.tsx#Layout")).toMatchObject({ kind: "ships", reason: "prop" });
    expect(found.get("routes/a/_layout.tsx#Inner")?.kind).toBe("static");
  });

  it("a default export outside routes is an ordinary component", () => {
    const found = classify({
      "/app/ui/price.tsx": `export default function Price({ n }) { return <b>{n}</b>; }`,
      "/app/ui/use.tsx": `import Price from "./price";
export function Use() { return <Price n={1} />; }`,
    });
    expect(found.get("ui/price.tsx#Price")?.kind).toBe("static");
  });

  it("the caller can say which files are entries", () => {
    const files = { "/app/ui/page.tsx": page };
    const sources: SourceFile[] = Object.entries(files).map(([file, source]) => ({ file, source }));
    const result = classifyComponents(sources, resolverFor(files), {
      isEntryFile: (file) => file.startsWith("/app/ui/"),
    });
    expect(result[0]).toMatchObject({ kind: "ships", reason: "prop" });
  });
});

describe("classifyComponents(): children must be placed exactly once", () => {
  it("a bare {children} stays static, so does children={children}", () => {
    const found = classify({
      "/app/a.tsx": `export function A({ children }) { return <section>{children}</section>; }`,
      "/app/b.tsx": `import { A } from "./a";
export function B({ children }) { return <A children={children} />; }`,
      "/app/page.tsx": `import { B } from "./b";
export function P({ n }) { return <B>{n}</B>; }`,
    });
    expect(found.get("a.tsx#A")?.kind).toBe("static");
    expect(found.get("b.tsx#B")?.kind).toBe("static");
  });

  it("forwarding children to a component that places them twice ships both", () => {
    const found = classify({
      "/app/twice.tsx": `export function Twice({ children }) { return <p>{children}{children}</p>; }`,
      "/app/wrap.tsx": `import { Twice } from "./twice";
export function Wrap({ children }) { return <Twice>{children}</Twice>; }`,
    });
    expect(found.get("twice.tsx#Twice")).toMatchObject({
      kind: "ships",
      reason: "children-misuse",
    });
    expect(found.get("wrap.tsx#Wrap")).toMatchObject({ kind: "ships", reason: "child-ships" });
  });

  it("props.children twice ships", () => {
    expectShips(
      `export function C(props) { return <p>{props.children}{props.children}</p>; }`,
      "children-misuse",
    );
  });
});

describe("classifyComponents(): package values", () => {
  const cases: [string, string, string][] = [
    [
      "nanostores",
      `import { atom } from "nanostores";`,
      `const s = atom(0); return <p>{s.get()}</p>;`,
    ],
    [
      "zustand",
      `import { create } from "zustand";`,
      `const s = create(() => ({})); return <p>{String(s)}</p>;`,
    ],
    [
      "solid-js",
      `import { createSignal } from "solid-js";`,
      `const [a] = createSignal(0); return <p>{a()}</p>;`,
    ],
    ["a workspace package", `import { cart } from "@acme/store";`, `return <p>{cart.count}</p>;`],
    [
      "a plain package function",
      `import { sortBy } from "lodash";`,
      `return <p>{String(sortBy([1]))}</p>;`,
    ],
  ];
  for (const [label, imports, body] of cases) {
    it(`${label}: ships with package-value`, () => {
      expectShips(`${imports}\nexport function C() { ${body} }`, "package-value");
    });
  }

  it("clsx, on the pure allowlist, stays static", () => {
    expect(
      one(`import clsx from "clsx";
export function C() { return <p class={clsx("a", "b")}>x</p>; }`).kind,
    ).toBe("static");
  });

  it("a local hook that calls into a package ships its users", () => {
    const found = classify({
      "/app/hook.ts": `import { create } from "zustand";
export function useCart() { return create(() => ({})); }`,
      "/app/c.tsx": `import { useCart } from "./hook";
export function C() { const c = useCart(); return <p>{String(c)}</p>; }`,
    });
    expect(found.get("c.tsx#C")).toMatchObject({ kind: "ships", reason: "helper-ships" });
  });
});

describe("classifyComponents(): side effects outside the component", () => {
  it("a side-effect-only import ships every component in the file", () => {
    const found = classify({
      "/app/polyfill.ts": `window.shim = 1;`,
      "/app/a.tsx": `import "./polyfill";
export function A() { return <p>x</p>; }`,
      "/app/b.tsx": `import "reflect-metadata";
export function B() { return <p>x</p>; }`,
    });
    expect(found.get("a.tsx#A")).toMatchObject({ kind: "ships", reason: "side-effect" });
    expect(found.get("b.tsx#B")).toMatchObject({ kind: "ships", reason: "side-effect" });
  });

  it("a stylesheet or asset import is not a side effect", () => {
    const found = classify({
      "/app/a.tsx": `import "./a.css";\nimport "./a.svg";\nexport function A() { return <p>x</p>; }`,
    });
    expect(found.get("a.tsx#A")?.kind).toBe("static");
  });

  it("a module-level statement ships the components in that file", () => {
    for (const top of [
      `register();`,
      `window.addEventListener("x", () => 1);`,
      `if (a) { b(); }`,
    ]) {
      const found = classify({ "/app/a.tsx": `${top}\nexport function A() { return <p>x</p>; }` });
      expect(found.get("a.tsx#A")).toMatchObject({ kind: "ships", reason: "side-effect" });
    }
  });

  it("a module-level declaration that runs browser code ships the file", () => {
    const found = classify({
      "/app/a.tsx": `const m = window.matchMedia("(a)");
export function A() { return <p>x</p>; }`,
    });
    expect(found.get("a.tsx#A")).toMatchObject({ kind: "ships", reason: "side-effect" });
  });

  it("a directive is not a statement with an effect", () => {
    const found = classify({
      "/app/a.tsx": `"use strict";\nexport function A() { return <p>x</p>; }`,
    });
    expect(found.get("a.tsx#A")?.kind).toBe("static");
  });

  it("a module-level let that something reassigns ships its readers", () => {
    const found = classify({
      "/app/m.tsx": `let count = 0;
export function inc(): void { count++; }
export function C() { return <p>{count}</p>; }
let fixed = 1;
export function D() { return <p>{fixed}</p>; }`,
    });
    expect(found.get("m.tsx#C")).toMatchObject({ kind: "ships", reason: "helper-ships" });
    expect(found.get("m.tsx#D")?.kind).toBe("static");
  });
});

describe("classifyComponents(): async and generator components", () => {
  it("ship until PRD-102", () => {
    expectShips(`export async function C() { return <p>x</p>; }`, "async-component");
    expectShips(`export const C = async () => <p>x</p>;`, "async-component");
    expectShips(`export function* C() { yield <p>x</p>; }`, "async-component");
  });
});

describe("classifyComponents(): reads that stay static", () => {
  it("Math.random() and window.location reads in markup do not ship", () => {
    expect(
      one(`export function C() { return <p>{Math.random()}{window.location.href}</p>; }`).kind,
    ).toBe("static");
  });

  it("a destructured default with a constant call site stays static", () => {
    const found = classify({
      "/app/b.tsx": `export function B({ size = "md" }) { return <b class={size}>x</b>; }`,
      "/app/p.tsx": `import { B } from "./b";
export function P() { return <B size="lg" />; }`,
    });
    expect(found.get("b.tsx#B")?.kind).toBe("static");
  });
});
