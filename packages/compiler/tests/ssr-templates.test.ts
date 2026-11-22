import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _BOOLEAN_ATTRIBUTES } from "../../core/src/dom/h";
import { _renderOutletSSR } from "../../core/src/dom/layout-outlet";
import { renderToString } from "../../core/src/ssr/render";
import { runWithServerUrl } from "../../core/src/ssr/server-url";
import { _ssrOrPlain, transform } from "../src/index";
import { BOOLEAN_ATTRIBUTES } from "../src/ssr-templates";

// Each case is a module compiled twice, once as today (JSX through jsx()) and
// once with the SSR target, and rendered through the same pipeline a page
// request uses. The two renders, hydration state included, must be identical.

const REPO = resolve(import.meta.dir, "..", "..", "..");

let app: string;
let caseCounter = 0;

beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-ssr-templates-")));
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "ssr-templates", type: "module" }),
  );
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
});

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
});

type Component = (props: Record<string, unknown>) => Node;

interface Compiled {
  dom: Component;
  ssr: Component;
  ssrCode: string;
}

async function compileBoth(source: string): Promise<Compiled> {
  const n = caseCounter++;
  const domFile = join(app, `dom-${n}.tsx`);
  const ssrFile = join(app, `ssr-${n}.tsx`);
  const ssrCode = transform(ssrFile, source, { ssr: true }).code;
  writeFileSync(domFile, transform(domFile, source).code);
  writeFileSync(ssrFile, ssrCode);
  const dom = (await import(domFile)).default as Component;
  const ssr = (await import(ssrFile)).default as Component;
  return { dom, ssr, ssrCode };
}

function renderPage(page: Component): Promise<string> {
  return runWithServerUrl(new Request("http://localhost/page?x=1"), "/page", () =>
    renderToString(async () => _renderOutletSSR({ layouts: [], page, params: {} }), {
      styles: new Set(),
      state: {},
    }),
  );
}

async function expectSameRender(source: string): Promise<Compiled & { html: string }> {
  const compiled = await compileBoth(source);
  const domHtml = await renderPage(compiled.dom);
  const ssrHtml = await renderPage(compiled.ssr);
  expect(ssrHtml).toBe(domHtml);
  return { ...compiled, html: ssrHtml };
}

// ---------------------------------------------------------------------------
// Static markup
// ---------------------------------------------------------------------------

describe("compileSSRTemplates() - static markup", () => {
  it("folds a static tree into one string", async () => {
    const { html, ssrCode } = await expectSameRender(`
      export default function Page() {
        return (
          <main class="page" id='root'>
            <h1 className="title">Items</h1>
            <p hidden data-x="a > b" data-active="/x" style="color: red">text with "quotes" and 'apostrophes'</p>
            <br />
            <img src="/a.png" alt="" />
          </main>
        );
      }
    `);
    expect(ssrCode).toContain("__fastSsrStatic(");
    expect(ssrCode).not.toContain("__fastSsrEl(");
    expect(html).toContain('<h1 class="title">Items</h1>');
  });

  it("keeps JSX whitespace rules for text", async () => {
    await expectSameRender(`
      export default function Page() {
        const x = "v";
        return (
          <div>
            first line
              second   line
            {x} after {" "} spaced{"  "}
            <span>  inline  </span>
            <b>
            </b>
            tail{x}
          </div>
        );
      }
    `);
  });

  it("leaves entities, tabs and non-ASCII text to the JSX transform", async () => {
    const { html } = await expectSameRender(
      "export default function Page() {\n" +
        "  return (\n" +
        "    <p>\n" +
        "      Terms &amp; conditions &nbsp;&copy; caf\u00e9 \u00a0 x\n" +
        "\tTabbed\tline\t\n" +
        "      <span>a&lt;b</span>{1}\t{2}\n" +
        "    </p>\n" +
        "  );\n" +
        "}\n",
    );
    expect(html).toContain("Terms &amp; conditions");
  });

  it("keeps a lone space between siblings as one space", async () => {
    const { html } = await expectSameRender(`
      export default function Page() {
        const x = "x";
        const y = "y";
        return <p><b>a</b> <i>b</i>{x} {y}</p>;
      }
    `);
    expect(html).toContain("<p><b>a</b> <i>b</i>x y</p>");
  });

  it("matches JSX whitespace rules for every mix of spaces, tabs and lines", async () => {
    const texts = [
      " ",
      "  ",
      "\\t",
      " \\t ",
      "\\n",
      "\\n \\n",
      " \\n ",
      "  lead",
      "trail  ",
      "  both  ",
      "a\\n  b",
      "  a\\n  b  ",
      "\\n  a  \\n",
      "\\n\\n  a\\n\\n  b\\n\\n",
      "a\\t\\nb",
      "\\ta",
      "a \\u00a0 b",
      " \\u00a0 ",
      "\\u00a0\\n",
    ];
    const cases = texts
      .map((text, index) => {
        const raw = JSON.parse(`"${text}"`) as string;
        return `<li data-case="${index}"><b>s</b>${raw}<i>e</i></li><li>${raw}</li><li>{v}${raw}{v}</li>`;
      })
      .join("\n");
    await expectSameRender(`
      export default function Page() {
        const v = "v";
        return (
          <ul>
${cases}
          </ul>
        );
      }
    `);
  });

  it("leaves attribute strings with entities, backslashes or line breaks to the runtime", async () => {
    await expectSameRender(
      "export default function Page() {\n" +
        '  return <div title="a &amp; b" data-path="C:\\\\dir" data-lines="one\n  two">x</div>;\n' +
        "}\n",
    );
  });
});

// ---------------------------------------------------------------------------
// Dynamic attributes and children
// ---------------------------------------------------------------------------

describe("compileSSRTemplates() - dynamic parts", () => {
  it("escapes dynamic attributes and text as the runtime does", async () => {
    const { ssrCode } = await expectSameRender(`
      const items = Array.from({ length: 5 }, (_, i) => ({ id: i, name: \`Item \${i} & <more> "q" 'a'\` }));
      export default function Page() {
        return (
          <ul class="list">
            {items.map((item) => (
              <li data-id={item.id} title={item.name}>{item.name}</li>
            ))}
          </ul>
        );
      }
    `);
    expect(ssrCode).toContain("__fastSsrEl(");
  });

  it("gives an element with plain attribute names its own renderer, and falls back on any other value", async () => {
    const { ssrCode, html } = await expectSameRender(`
      import { state } from "@fast/core";
      export default function Page() {
        const n = state(2);
        const fn = function named() { return 1; };
        return (
          <ul>
            <li data-id={1} title={"a \\"q\\" & b"}>{"x < y"}</li>
            <li data-id={null} title={undefined}>{0}{true}{false}</li>
            <li data-id={fn}>{fn}</li>
            <li data-id={n}>{n}</li>
            <li data-id={{ a: 1 }}>{[["deep", <b>{"&"}</b>], null]}</li>
            <li data-id={1}>{[n, "after"]}</li>
            <li className={"c"} onClick={() => {}}>{"handler"}</li>
          </ul>
        );
      }
    `);
    expect(ssrCode).toContain("function __fastSsrR");
    // onClick is client-only, so that element keeps the general call.
    expect(ssrCode).toMatch(/__fastSsrEl\(__fastSsrT\d+, \(\) => \{\}\)/);
    expect(html).toContain('<li data-id="1" title="a &quot;q&quot; &amp; b">x &lt; y</li>');
  });

  it("renders every kind of child value the runtime accepts", async () => {
    await expectSameRender(`
      export default function Page() {
        const nested = [["a", ["b", null, 3]], false, undefined, <i>i</i>];
        const obj = { toString: () => "<obj>" };
        return (
          <div>
            {null}{false}{undefined}{true}{0}{-1.5}{NaN}{""}
            {nested}
            {obj}
            {[]}
            {[[[]]]}
            {"<raw & text>"}
            {123n}
          </div>
        );
      }
    `);
  });

  it("escapes an object child, such as an Error, on both paths", async () => {
    const { html } = await expectSameRender(`
      export default function Page() {
        const error = new Error("<script>alert(1)</script>");
        const obj = { toString: () => "<img src=x onerror=alert(1)>" };
        return (
          <div>
            <p>{error}</p>
            {obj}
            <>{error}</>
          </div>
        );
      }
    `);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("Error: &lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("folds boolean attributes from the same list the runtime renders them by", () => {
    expect([...BOOLEAN_ATTRIBUTES].sort()).toEqual([..._BOOLEAN_ATTRIBUTES].sort());
  });

  it("renders class, style objects and strings, booleans and odd values like the runtime", async () => {
    await expectSameRender(`
      export default function Page() {
        const cls = "a \\"b\\" & c";
        const style = { backgroundColor: "red", fontSize: 12, "--x": "y" };
        const nothing = null;
        return (
          <div className={cls} style={style} data-null={nothing} data-undef={undefined} data-num={4}
            data-bool={false} data-obj={{ a: 1 }} aria-label={\`label \${cls}\`} data-active={cls}
            onlabel="plain" disabled>
            <span style={"color: red; content: \\"x\\""} class={cls} />
            <span style={nothing} />
            <span style={undefined} />
            <input value={cls} checked={true} />
            <div dangerouslySetInnerHTML={{ __html: "<b>x</b>" }} />
          </div>
        );
      }
    `);
  });

  it("joins class and className on one element into one class attribute, class first", async () => {
    const { html } = await expectSameRender(`
      export default function Page() {
        const extra = "y";
        return (
          <div>
            <p className="b" class="a">static</p>
            <p className={extra} class="x">dynamic</p>
            <svg class="icon" className={extra} />
          </div>
        );
      }
    `);
    expect(html).toContain('<p class="a b">static</p>');
    expect(html).toContain('<p class="x y">dynamic</p>');
    expect(html).toContain('<svg class="icon y"></svg>');
  });

  // PRD-133: data-* renders as written; an <a href> stays on the runtime, which marks the active link.
  it("renders data-* as written, and marks the active link as the runtime does", async () => {
    const { html } = await expectSameRender(`
      import { url } from "@fast/core";
      export default function Page() {
        return (
          <nav data-active="nav" data-none={null}>
            <a href="/page" class="text-sm data-[active=true]:underline" data-active={String(url.pathname === "/page")}>here</a>
            <a href="/other" data-active={url.pathname === "/other"} activeClass="on">other</a>
            <a href="/page?q=1" activeClass="on" class="base">query</a>
          </nav>
        );
      }
    `);
    expect(html).toContain('<nav data-active="nav">');
    expect(html).toContain(
      '<a href="/page" class="text-sm data-[active=true]:underline" data-active="true" data-fast-ev="e0" aria-current="page">here</a>',
    );
    // A url-derived attribute is reactive, and an activeClass link carries a marker.
    expect(html).toContain('<a href="/other" data-active="false" data-fast-ev="e1">');
    expect(html).toContain(
      '<a href="/page?q=1" class="base on" data-fast-ev="e2" aria-current="page">',
    );
    expect(html).not.toContain("activeClass");
  });

  it("marks event handlers and reactive attributes, numbering them as the runtime does", async () => {
    const { html } = await expectSameRender(`
      import { state } from "@fast/core";
      export default function Page() {
        const count = state(1);
        const label = state("x");
        return (
          <section>
            <button onClick={() => count.value++}>+</button>
            <p class={label.value} title="t">{count.value} items</p>
            <div>
              <span onMouseEnter={() => {}} data-x={count.value}>{label}</span>
              <span>{count.value > 0 ? <b onClick={() => {}}>yes</b> : null}</span>
            </div>
            <a onClick={() => {}} href="/x">link</a>
          </section>
        );
      }
    `);
    expect(html).toContain('data-fast-ev="e0"');
    expect(html).toContain("<!--fast:c0-->");
  });

  it("writes innerHTML verbatim as the element's content, as the runtime does", async () => {
    const { html, ssrCode } = await expectSameRender(`
      import { state, trustedHtml } from "@fast/core";
      const post = '<h2>Title</h2><p>One &amp; <em>two</em></p>';
      export default function Page() {
        const body = state("<p>live</p>");
        return (
          <main>
            <article class="prose" innerHTML={trustedHtml(post)} title={"t"} />
            <div innerHTML={trustedHtml(body.value)}></div>
            <section><aside innerHTML={trustedHtml("<i>x</i>")} /><p>after</p></section>
          </main>
        );
      }
    `);
    expect(ssrCode).toContain("__fastSsrEl(");
    expect(ssrCode).not.toContain("innerHTML=");
    expect(html).toContain(
      '<article class="prose" data-fast-html title="t"><h2>Title</h2><p>One &amp; <em>two</em></p></article>',
    );
    expect(html).toMatch(/<div data-fast-html data-fast-ev="e\d+"><p>live<\/p><\/div>/);
    expect(html).toContain("<aside data-fast-html><i>x</i></aside><p>after</p>");
  });

  it("leaves innerHTML with children, or as a string literal, to the runtime, which refuses it", () => {
    const code = transform(
      "refused.tsx",
      `export default function Page() {
        return <main><div innerHTML="<b>raw</b>" /><p innerHTML={html}>child</p></main>;
      }`,
      { ssr: true },
    ).code;
    expect(code).toContain('innerHTML="<b>raw</b>"');
    expect(code).toContain("<p innerHTML={html}>child</p>");
  });

  it("evaluates reactive children once, in source order", async () => {
    const { html } = await expectSameRender(`
      import { compute, state } from "@fast/core";
      let calls = 0;
      export default function Page() {
        const items = state(["a", "b"]);
        const show = state(true);
        const counted = compute(() => { calls++; return calls; });
        return (
          <div>
            {show.value && <p>shown {items.value.length}</p>}
            {items.value.map((item) => <li onClick={() => {}}>{item}</li>)}
            <span>{counted}</span>
            {show.value ? "text & more" : <b>no</b>}
            {show.value ? null : <b>no</b>}
          </div>
        );
      }
    `);
    expect(html).toContain('<!--fast:c3--><li data-fast-ev="e0">a</li>');
  });

  it("keeps an element JSX for the runtime when it cannot prove the same output", async () => {
    const { ssrCode } = await expectSameRender(`
      import { state } from "@fast/core";
      export default function Page() {
        const text = state("hi");
        const checked = state(true);
        const rest = { id: "spread", "data-x": 1 };
        const rows = [1, 2];
        return (
          <form>
            <input bind:value={text} />
            <input type="checkbox" bind:checked={checked} />
            <div {...rest} class="after">spread</div>
            {rows.map((row) => <p key={row}>{row}</p>)}
            <svg viewBox="0 0 10 10"><use xlink:href="#a" /><path d="M0 0" /></svg>
            <div class="a" class="b">dup</div>
            <div children="as prop" />
          </form>
        );
      }
    `);
    expect(ssrCode).toContain("<input bind:value=");
    expect(ssrCode).toContain("{...rest}");
  });

  it("keeps every <script> JSX, so the runtime decides whether the page's CSP trusts it", async () => {
    const { ssrCode } = await expectSameRender(`
      export default function Page() {
        return <main><p>a</p><script src="/a.js"></script><script type="module" src="/b.js" /></main>;
      }
    `);
    expect(ssrCode).toContain(`<script src="/a.js"></script>`);
    expect(ssrCode).toContain(`<script type="module" src="/b.js" />`);
  });
});

// ---------------------------------------------------------------------------
// Components and control flow
// ---------------------------------------------------------------------------

describe("compileSSRTemplates() - components and control flow", () => {
  it("passes compiled elements to components as children", async () => {
    await expectSameRender(`
      function Card(props: { title: string; children?: unknown }) {
        return <article><h2>{props.title}</h2>{props.children}</article>;
      }
      function Row(props: { n: number }) {
        return <li data-n={props.n}>row {props.n}</li>;
      }
      export default function Page() {
        return (
          <div>
            <Card title="One"><p>body</p><p>more</p></Card>
            <Card title="Two" />
            <ul>{[1, 2, 3].map((n) => <Row key={n} n={n} />)}</ul>
            <>
              <span>in a fragment</span> and text
            </>
          </div>
        );
      }
    `);
  });

  it("matches Show, Switch, Match and For markers", async () => {
    await expectSameRender(`
      import { For, Match, Show, state, Switch } from "@fast/core";
      export default function Page() {
        const open = state(true);
        const closed = state(false);
        const tab = state("b");
        const items = state([{ id: 1, name: "Alice" }, { id: 2, name: "Bob & <Co>" }]);
        return (
          <section style={{ padding: "1rem" }}>
            <Show when={open} fallback={<p>Closed</p>}><section data-testid="shown">Shown</section></Show>
            <Show when={closed} fallback={<p onClick={() => {}}>Closed</p>}><b>never</b></Show>
            <Switch>
              <Match when={tab.value === "a"}><span>A</span></Match>
              <Match when={tab.value === "b"}><span onClick={() => {}}>B {tab.value}</span></Match>
            </Switch>
            <ul>
              <For each={items}>
                {(item) => (
                  <li key={item.id} data-testid={\`li-\${item.id}\`}>{item.name}</li>
                )}
              </For>
            </ul>
            <For each={items}>{(item) => <><b>{item.name}</b><i>x</i></>}</For>
          </section>
        );
      }
    `);
  });

  it("matches ErrorBoundary, Dynamic and Portal output", async () => {
    await expectSameRender(`
      import { Dynamic, ErrorBoundary, Portal, PortalTarget, state } from "@fast/core";
      function Boom(): Node {
        throw new Error("boom");
      }
      export default function Page() {
        const n = state(2);
        return (
          <main>
            <ErrorBoundary fallback={(error: Error) => <p class="err">{error.message}</p>}>
              <Boom />
            </ErrorBoundary>
            <ErrorBoundary fallback={<p>never</p>}>
              <div>fine {n.value}</div>
            </ErrorBoundary>
            <Dynamic fallback={<p>loading</p>}>
              <div>dynamic {n.value}</div>
            </Dynamic>
            <Portal to="modal"><div class="modal">in portal</div></Portal>
            <PortalTarget name="modal" />
          </main>
        );
      }
    `);
  });

  it("matches a layout around a page", async () => {
    const layout = await compileBoth(`
      export default function Layout(props: { children: unknown }) {
        return <div class="layout"><nav><a href="/">Home</a></nav>{props.children}</div>;
      }
    `);
    const page = await compileBoth(`
      import { state } from "@fast/core";
      export default function Page() {
        const n = state(1);
        return <p onClick={() => n.value++}>{n.value}</p>;
      }
    `);
    function render(withLayout: Component, withPage: Component): Promise<string> {
      return renderToString(async () =>
        _renderOutletSSR({ layouts: [withLayout], page: withPage, params: {} }),
      );
    }
    expect(await render(layout.ssr, page.ssr)).toBe(await render(layout.dom, page.dom));
  });
});

// ---------------------------------------------------------------------------
// PRD-49: bind: on a field of a form with an action renders its name
// ---------------------------------------------------------------------------

describe("compileSSRTemplates() - form field names", () => {
  it("names bound fields, nested and array paths, alike in both targets", async () => {
    const { html, ssrCode } = await expectSameRender(`
      import { form } from "@fast/core";
      const signup = form({
        fields: {
          handle: { value: "ada" },
          agree: { value: true },
          address: { city: { value: "Paris" } },
          tags: { type: "array", initial: [{ label: "x" }], fields: { label: { value: "" } } },
        },
        action: async () => {},
      });
      export default function Page() {
        return (
          <div>
            <input bind:value={signup.handle} />
            <input type="checkbox" bind:checked={signup.agree} />
            <input bind:value={signup.address.city} />
            <input bind:value={signup.tags[0].label} />
            <input name="own" bind:value={signup.handle} />
          </div>
        );
      }
    `);
    expect(ssrCode).toContain("<input bind:value=");
    expect(html).toContain('<input value="ada" name="handle"');
    expect(html).toContain('<input type="checkbox" checked name="agree"');
    expect(html).toContain('<input value="Paris" name="address.city"');
    expect(html).toContain('<input value="x" name="tags.0.label"');
    expect(html).toContain('<input name="own" value="ada"');
  });

  it("a form without an action renders no names", async () => {
    const { html } = await expectSameRender(`
      import { form } from "@fast/core";
      const plain = form({ fields: { handle: { value: "" } } });
      export default function Page() {
        return <input bind:value={plain.handle} />;
      }
    `);
    expect(html).not.toContain("name=");
  });
});

// ---------------------------------------------------------------------------
// Source shape
// ---------------------------------------------------------------------------

describe("compileSSRTemplates() - emitted code", () => {
  it("keeps every line where it was written", () => {
    const source = [
      "export default function Page(props: { a: string }) {",
      "  return (",
      "    <main>",
      "      <h1>",
      "        Title",
      "      </h1>",
      "      <p class={props.a}>",
      "        {props.a}",
      "      </p>",
      "    </main>",
      "  );",
      "}",
      "export const marker = 1;",
    ].join("\n");
    const code = transform("page.tsx", source, { ssr: true }).code;
    expect(code.split("\n").length).toBe(source.split("\n").length);
    expect(code.split("\n")[12]).toBe("export const marker = 1;");
  });

  it("reports no fallback when the SSR pass succeeds", () => {
    const result = transform("page.tsx", "export const p = <p>{1}</p>;\n", { ssr: true });
    expect(result.ssrFallback).toBeUndefined();
  });

  it("falls back to the plain output, and says why, when the SSR pass throws", () => {
    const failing = (): string => {
      throw new Error("boom");
    };
    const result = _ssrOrPlain("page.tsx", "const plain = 1;\n", failing);
    expect(result.code).toBe("const plain = 1;\n");
    expect(result.ssrFallback).toBe("boom");
  });

  it("leaves a module without intrinsic elements unchanged", () => {
    const source =
      "export function Wrap(p: { children: unknown }) { return <Inner>{p.children}</Inner>; }\n";
    expect(transform("wrap.tsx", source, { ssr: true }).code).toBe(
      transform("wrap.tsx", source).code,
    );
  });
});
