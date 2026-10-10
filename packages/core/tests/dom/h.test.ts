import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { Fragment, h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

// ---------------------------------------------------------------------------
// Task 1: h() — creates real DOM elements with props and children
// ---------------------------------------------------------------------------
describe("h() — element creation", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  it("creates an HTMLElement of the correct tag", () => {
    const el = h("div", null) as HTMLElement;
    expect(el.tagName.toLowerCase()).toBe("div");
  });

  it("sets static attributes via setAttribute", () => {
    const el = h("input", { type: "text", placeholder: "Enter text" }) as HTMLElement;
    expect(el.getAttribute("type")).toBe("text");
    expect(el.getAttribute("placeholder")).toBe("Enter text");
  });

  it("sets className as a direct property", () => {
    const el = h("div", { className: "foo bar" }) as HTMLElement;
    expect(el.className).toBe("foo bar");
  });

  it("sets style as an object", () => {
    const el = h("div", { style: { color: "red", fontSize: "16px" } }) as HTMLElement;
    expect((el as HTMLElement).style.color).toBe("red");
  });

  it("attaches event listeners for onX props", () => {
    let clicked = false;
    const el = h("button", {
      onClick: () => {
        clicked = true;
      },
    }) as HTMLElement;
    document.body.appendChild(el);
    el.click();
    expect(clicked).toBe(true);
    el.remove();
  });

  it("appends static string child as a text node", () => {
    const el = h("p", null, "Hello world") as HTMLElement;
    expect(el.textContent).toBe("Hello world");
  });

  it("appends static number child as a text node", () => {
    const el = h("span", null, 42) as HTMLElement;
    expect(el.textContent).toBe("42");
  });

  it("appends multiple children", () => {
    const el = h("div", null, "foo", " ", "bar") as HTMLElement;
    expect(el.textContent).toBe("foo bar");
  });

  it("appends nested element children", () => {
    const inner = h("span", null, "inner") as HTMLElement;
    const outer = h("div", null, inner) as HTMLElement;
    expect(outer.firstChild).toBe(inner);
    expect(outer.textContent).toBe("inner");
  });

  it("ignores null and undefined children", () => {
    const el = h("div", null, null, undefined, "text") as HTMLElement;
    expect(el.textContent).toBe("text");
    expect(el.childNodes.length).toBe(1);
  });

  it("ignores boolean false children", () => {
    const el = h("div", null, false, "visible") as HTMLElement;
    expect(el.textContent).toBe("visible");
  });

  it("Fragment wraps children in a DocumentFragment", () => {
    const frag = Fragment({ children: ["a", "b"] }) as DocumentFragment;
    expect(frag.childNodes.length).toBe(2);
    expect(frag.childNodes[0].textContent).toBe("a");
    expect(frag.childNodes[1].textContent).toBe("b");
  });
});

// ---------------------------------------------------------------------------
// Task 2: Non-reactive component execution — runs exactly once
// ---------------------------------------------------------------------------
describe("h() — component function execution", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  it("calls a function component once and uses its return value", () => {
    let calls = 0;
    function Greeting({ name }: { name: string; children?: unknown }) {
      calls++;
      return h("p", null, `Hello, ${name}`);
    }

    const el = h(Greeting, { name: "World" }) as HTMLElement;
    expect(calls).toBe(1);
    expect(el.textContent).toBe("Hello, World");
  });

  it("component call count stays 1 even after state changes", () => {
    let calls = 0;
    const count = state(0);

    function Counter() {
      calls++;
      // Reactive child — compute subscribes internally, component does not re-run
      return h(
        "div",
        null,
        compute(() => count.value),
      );
    }

    h(Counter, {});
    count.value = 1;
    count.value = 2;

    expect(calls).toBe(1);
  });

  it("child components are each called exactly once during initial render", () => {
    let parentCalls = 0;
    let childCalls = 0;

    function Child() {
      childCalls++;
      return h("span", null, "child");
    }
    function Parent() {
      parentCalls++;
      return h("div", null, h(Child, {}));
    }

    h(Parent, {});
    expect(parentCalls).toBe(1);
    expect(childCalls).toBe(1);
  });

  it("component receives plain values — props are not signals", () => {
    let received: unknown;
    function Inspect({ value }: { value: unknown }) {
      received = value;
      return h("div", null);
    }

    h(Inspect, { value: 42 });
    expect(received).toBe(42);
  });
});

// ---------------------------------------------------------------------------
// Task 1 (continued): reactive compute() children update the DOM in place
// ---------------------------------------------------------------------------
describe("h() — reactive compute() children", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  it("compute() child renders initial value", () => {
    const s = state("hello");
    const el = h(
      "div",
      null,
      compute(() => s.value),
    ) as HTMLElement;
    expect(el.textContent).toBe("hello");
  });

  it("compute() child updates text node when dep changes", () => {
    const s = state("hello");
    const el = h(
      "div",
      null,
      compute(() => s.value),
    ) as HTMLElement;

    s.value = "world";
    expect(el.textContent).toBe("world");
  });

  it("multiple compute() children update independently", () => {
    const a = state("A");
    const b = state("B");
    const el = h(
      "div",
      null,
      compute(() => a.value),
      " ",
      compute(() => b.value),
    ) as HTMLElement;

    expect(el.textContent).toBe("A B");
    a.value = "X";
    expect(el.textContent).toBe("X B");
    b.value = "Y";
    expect(el.textContent).toBe("X Y");
  });
});

// ---------------------------------------------------------------------------
// Task 1 (PRD-37): string style in SSR mode
// ---------------------------------------------------------------------------
describe("h() — string style prop (SSR mode)", () => {
  beforeEach(() => {
    _setSSR(true);
    _setSSRStringMode(true);
  });
  afterEach(() => {
    _setSSRStringMode(false);
    _setSSR(true);
  });

  it("emits style attribute from string value", () => {
    const result = h("div", { style: "color:red;font-size:16px" }) as unknown as string;
    expect(String(result)).toContain('style="color:red;font-size:16px"');
  });

  it("emits empty style attribute from empty string", () => {
    const result = h("div", { style: "" }) as unknown as string;
    expect(String(result)).toContain('style=""');
  });

  it("escapes HTML-injectable characters in string style", () => {
    const result = h("div", { style: 'color:red"><script>' }) as unknown as string;
    // The injected quote and angle brackets must be escaped
    expect(String(result)).not.toContain('"><script>');
    expect(String(result)).toContain("&quot;");
  });

  it("object style still works — no regression", () => {
    const result = h("div", { style: { color: "red" } }) as unknown as string;
    expect(String(result)).toContain('style="color:red"');
  });
});

// ---------------------------------------------------------------------------
// Task 2 (PRD-37): string style in browser mode
// ---------------------------------------------------------------------------
describe("h() — string style prop (browser mode)", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("sets style attribute from string value via setAttribute", () => {
    const el = h("div", { style: "color:red;font-size:16px" }) as HTMLElement;
    expect(el.getAttribute("style")).toBe("color:red;font-size:16px");
  });

  it("empty string style sets an empty style attribute without error", () => {
    const el = h("div", { style: "" }) as HTMLElement;
    expect(el.getAttribute("style")).toBe("");
  });

  it("object style still works — no regression", () => {
    const el = h("div", { style: { color: "red" } }) as HTMLElement;
    expect(el.style.color).toBe("red");
  });
});

// ---------------------------------------------------------------------------
// Task 4 (PRD-37): reactive string styles update via setAttribute
// ---------------------------------------------------------------------------
describe("h() — reactive string style prop", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("compute() string style updates setAttribute on signal change", () => {
    const color = state("red");
    const el = h("div", { style: compute(() => `color:${color.value}`) }, null) as HTMLElement;

    expect(el.getAttribute("style")).toBe("color:red");
    color.value = "blue";
    expect(el.getAttribute("style")).toBe("color:blue");
  });

  it("setAttribute replaces the full style attribute on each update", () => {
    const s = state("color:red");
    const el = h("div", { style: compute(() => s.value) }) as HTMLElement;

    expect(el.getAttribute("style")).toBe("color:red");
    s.value = "color:blue;font-weight:bold";
    expect(el.getAttribute("style")).toBe("color:blue;font-weight:bold");
  });
});

// ---------------------------------------------------------------------------
// SVG — inline icons only draw when every element is in the SVG namespace
// ---------------------------------------------------------------------------
describe("h() — SVG elements", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  const SVG_NS = "http://www.w3.org/2000/svg";

  it("creates svg and its shapes in the SVG namespace", () => {
    const svg = h(
      "svg",
      { width: "16", height: "16", viewBox: "0 0 24 24", fill: "none" },
      h("path", { d: "M5 12l5 5 9-10", stroke: "currentColor" }),
      h("circle", { cx: "12", cy: "12", r: "9" }),
      h("g", null, h("rect", { x: "1", y: "1", width: "2", height: "2" })),
    ) as Element;
    expect(svg.namespaceURI).toBe(SVG_NS);
    for (const child of svg.querySelectorAll("*")) expect(child.namespaceURI).toBe(SVG_NS);
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.querySelector("path")?.getAttribute("d")).toBe("M5 12l5 5 9-10");
  });

  it("sets className on an SVG element as its class attribute", () => {
    const svg = h("svg", { className: "icon" }) as Element;
    expect(svg.getAttribute("class")).toBe("icon");
  });

  it("applies a reactive className to an SVG element", () => {
    const cls = state("a");
    const svg = h("svg", { className: compute(() => cls.value) }) as Element;
    expect(svg.getAttribute("class")).toBe("a");
    cls.value = "b";
    expect(svg.getAttribute("class")).toBe("b");
  });

  it("keeps HTML elements in the HTML namespace", () => {
    expect((h("div", null) as Element).namespaceURI).toBe("http://www.w3.org/1999/xhtml");
  });
});
