import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _icon, type IconNode } from "../../src/dom/icon";
import { compute } from "../../src/reactivity/compute";
import { _setHydrating, _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

const HOUSE: IconNode = [
  "svg",
  { xmlns: "http://www.w3.org/2000/svg", width: "1em", height: "1em", viewBox: "0 0 24 24" },
  [
    [
      "g",
      { fill: "none", stroke: "currentColor" },
      [
        ["path", { d: "M3 10z" }, []],
        ["animate", { attributeName: "opacity" }, []],
      ],
    ],
  ],
];
const House = _icon(HOUSE);

// ---------------------------------------------------------------------------
// PRD-131 Task 1: icon components on the client
// ---------------------------------------------------------------------------

describe("_icon(): on the client", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renders the tree inline, every node in the SVG namespace", () => {
    const svg = House() as Element;
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    const animate = svg.querySelector("animate") as Element;
    expect(animate.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.querySelector("path")?.getAttribute("d")).toBe("M3 10z");
  });

  it("no label: aria-hidden, no role", () => {
    const svg = House() as Element;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("role")).toBeNull();
  });

  it("aria-label: role img, not hidden", () => {
    const svg = House({ "aria-label": "Home" }) as Element;
    expect(svg.getAttribute("aria-label")).toBe("Home");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-hidden")).toBeNull();
  });

  it("title: an SVG title element and role img", () => {
    const svg = House({ title: "Home" }) as Element;
    const title = svg.firstChild as Element;
    expect(title.nodeName.toLowerCase()).toBe("title");
    expect(title.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(title.textContent).toBe("Home");
    expect(svg.getAttribute("role")).toBe("img");
  });

  it("width, height, style and other SVG attributes override the defaults", () => {
    const svg = House({ width: 32, height: "2rem", "stroke-width": "1.5", style: "color:red" });
    const el = svg as Element;
    expect(el.getAttribute("width")).toBe("32");
    expect(el.getAttribute("height")).toBe("2rem");
    expect(el.getAttribute("stroke-width")).toBe("1.5");
    expect(el.getAttribute("style")).toContain("red");
  });

  it("class and className set the class; a compiled default class comes first", () => {
    expect((House({ class: "a" }) as Element).getAttribute("class")).toBe("a");
    expect((House({ className: "b" }) as Element).getAttribute("class")).toBe("b");
    const Styled = _icon(["svg", { class: "icon" }, []]);
    expect((Styled({ class: "big" }) as Element).getAttribute("class")).toBe("icon big");
  });

  it("a reactive class updates", () => {
    const cls = state("a");
    const svg = House({ class: compute(() => cls.value) }) as Element;
    expect(svg.getAttribute("class")).toBe("a");
    cls.value = "b";
    expect(svg.getAttribute("class")).toBe("b");
  });

  it("renders as a JSX component through h()", () => {
    const el = h("span", {}, h(House as never, { class: "x" })) as Element;
    expect(el.querySelector("svg")?.getAttribute("class")).toBe("x");
  });
});

// ---------------------------------------------------------------------------
// PRD-131 Task 1: icon components in SSR and hydration
// ---------------------------------------------------------------------------

describe("_icon(): in SSR", () => {
  beforeEach(() => _setSSRStringMode(true));
  afterEach(() => _setSSRStringMode(false));

  it("renders the same markup as a string", () => {
    const html = String(House({ title: "Home & garden", class: "i" }));
    expect(html).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24" class="i" role="img">' +
        "<title>Home &amp; garden</title>" +
        '<g fill="none" stroke="currentColor"><path d="M3 10z"></path><animate attributeName="opacity"></animate></g></svg>',
    );
  });

  it("no label: aria-hidden in the markup", () => {
    expect(String(House())).toContain('aria-hidden="true"');
  });
});

describe("_icon(): hydration", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });
  afterEach(() => {
    _setSSRStringMode(false);
    _setSSR(true);
  });

  it("adopts the server markup and keeps a reactive class live", async () => {
    const cls = state("a");
    const count = state(0);
    const app = (): Node =>
      h(
        "div",
        {},
        h(House as never, { id: "icon", class: compute(() => cls.value) }),
        h(
          "p",
          { id: "count" },
          compute(() => String(count.value)),
        ),
      );
    _setSSR(true);
    _setSSRStringMode(true);
    const html = await renderToString(app);
    _setSSRStringMode(false);
    (document.getElementById("root") as HTMLElement).innerHTML = html;
    _setSSR(false);
    _setHydrating(false);
    hydrateApp(app);
    const svg = document.getElementById("icon") as Element;
    expect(svg.querySelectorAll("path").length).toBe(1);
    cls.value = "b";
    count.value = 1;
    expect(svg.getAttribute("class")).toBe("b");
    expect(document.getElementById("count")?.textContent).toBe("1");
    expect(document.querySelectorAll("svg").length).toBe(1);
  });
});
