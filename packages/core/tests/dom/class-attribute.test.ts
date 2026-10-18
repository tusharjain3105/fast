import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setHydrating, _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// ---------------------------------------------------------------------------
// PRD-120: class renders like className on the client
// ---------------------------------------------------------------------------

describe("h() — class on the client", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("sets a static class on an HTML element", () => {
    const el = h("div", { class: "foo bar" }) as HTMLElement;
    expect(el.className).toBe("foo bar");
  });

  it("updates a reactive class on an HTML element", () => {
    const cls = state("a");
    const el = h("div", { class: compute(() => cls.value) }) as HTMLElement;
    expect(el.className).toBe("a");
    cls.value = "b";
    expect(el.className).toBe("b");
  });

  it("reactive class that becomes null — same result as className", () => {
    const cls = state<string | null>("a");
    const viaClass = h("div", { class: compute(() => cls.value) }) as HTMLElement;
    const viaClassName = h("div", { className: compute(() => cls.value) }) as HTMLElement;
    cls.value = null;
    expect(viaClass.className).toBe(viaClassName.className);
  });

  it("sets static and reactive class on an SVG element", () => {
    const cls = state("a");
    const svg = h("svg", { class: "icon" }, h("path", { class: compute(() => cls.value) }));
    const path = (svg as Element).querySelector("path") as Element;
    expect((svg as Element).getAttribute("class")).toBe("icon");
    expect(path.getAttribute("class")).toBe("a");
    cls.value = "b";
    expect(path.getAttribute("class")).toBe("b");
  });

  it("class and className together — joined, class first, in either prop order", () => {
    const a = h("div", { class: "x", className: "y" }) as HTMLElement;
    const b = h("div", { className: "y", class: "x" }) as HTMLElement;
    expect(a.className).toBe("x y");
    expect(b.className).toBe("x y");
  });

  it("class and className together — both reactive, both keep updating", () => {
    const one = state("x");
    const two = state("y");
    const el = h("div", {
      className: compute(() => two.value),
      class: compute(() => one.value),
    }) as HTMLElement;
    expect(el.className).toBe("x y");
    one.value = "p";
    expect(el.className).toBe("p y");
    two.value = "q";
    expect(el.className).toBe("p q");
  });

  it("class and className together on SVG — joined and updating", () => {
    const flag = state("on");
    const svg = h("svg", { class: compute(() => flag.value), className: "icon" }) as Element;
    expect(svg.getAttribute("class")).toBe("on icon");
    flag.value = "off";
    expect(svg.getAttribute("class")).toBe("off icon");
  });

  it("class and className together — an empty or missing side adds no stray space", () => {
    expect((h("div", { class: "", className: "y" }) as HTMLElement).className).toBe("y");
    expect((h("div", { class: "x", className: undefined }) as HTMLElement).className).toBe("x");
  });
});

// ---------------------------------------------------------------------------
// PRD-120: class in SSR string mode
// ---------------------------------------------------------------------------

describe("h() — class in SSR", () => {
  beforeEach(() => _setSSRStringMode(true));
  afterEach(() => _setSSRStringMode(false));

  it("renders static and reactive class as a class attribute", () => {
    expect(String(h("div", { class: "a" }))).toBe('<div class="a"></div>');
    expect(String(h("div", { class: compute(() => "b") }))).toContain('class="b"');
  });

  it("class and className together — one class attribute, class first", () => {
    const html = String(h("div", { className: "y", class: "x" }));
    expect(html).toBe('<div class="x y"></div>');
  });

  it("class and className together on SVG — one class attribute", () => {
    const html = String(h("svg", { class: compute(() => "on"), className: "icon" }));
    expect(html).toContain('class="on icon"');
    expect(html.match(/class=/g)?.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// PRD-120: class hydrates and updates
// ---------------------------------------------------------------------------

describe("hydrateApp() — class", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });
  afterEach(() => {
    _setSSRStringMode(false);
    _setSSR(true);
  });

  async function renderAndHydrate(app: () => Node): Promise<void> {
    _setSSR(true);
    _setSSRStringMode(true);
    const html = await renderToString(app);
    _setSSRStringMode(false);
    (document.getElementById("root") as HTMLElement).innerHTML = html;
    _setSSR(false);
    _setHydrating(false);
    hydrateApp(app);
  }

  it("a reactive class adopts the server markup and updates", async () => {
    const cls = state("a");
    await renderAndHydrate(() => h("div", { id: "el", class: compute(() => cls.value) }, "x"));
    const el = document.getElementById("el") as HTMLElement;
    expect(el.className).toBe("a");
    cls.value = "b";
    expect(el.className).toBe("b");
  });

  it("a reactive class on SVG updates after hydration", async () => {
    const cls = state("a");
    await renderAndHydrate(() =>
      h("svg", { id: "icon" }, h("path", { id: "p", class: compute(() => cls.value) })),
    );
    const path = document.getElementById("p") as Element;
    expect(path.getAttribute("class")).toBe("a");
    cls.value = "b";
    expect(path.getAttribute("class")).toBe("b");
  });

  it("a reactive className on SVG updates after hydration", async () => {
    const cls = state("a");
    await renderAndHydrate(() =>
      h("svg", { id: "icon2" }, h("path", { id: "p2", className: compute(() => cls.value) })),
    );
    const path = document.getElementById("p2") as Element;
    cls.value = "b";
    expect(path.getAttribute("class")).toBe("b");
  });

  it("class and className together hydrate as one list and update", async () => {
    const cls = state("a");
    await renderAndHydrate(() =>
      h("div", { id: "both", className: "base", class: compute(() => cls.value) }, "x"),
    );
    const el = document.getElementById("both") as HTMLElement;
    expect(el.className).toBe("a base");
    cls.value = "b";
    expect(el.className).toBe("b base");
  });
});
