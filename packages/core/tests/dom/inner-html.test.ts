import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { isTrustedHtml, trustedHtml } from "../../src/dom/trusted-html";
import { _ssrElement } from "../../src/jsx-runtime";
import { compute } from "../../src/reactivity/compute";
import { _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

const POST = '<h2 id="t">Title</h2><p>One &amp; <em>two</em></p>';

// A spy on one element's innerHTML writes, installed after h() made it.
function countWrites(el: Element): { count: number } {
  const counter = { count: 0 };
  const descriptor = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "innerHTML",
  ) as PropertyDescriptor;
  Object.defineProperty(el, "innerHTML", {
    configurable: true,
    get(): string {
      return descriptor.get?.call(el) as string;
    },
    set(value: string): void {
      counter.count++;
      descriptor.set?.call(el, value);
    },
  });
  return counter;
}

function withProduction(fn: () => void): void {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    fn();
  } finally {
    process.env.NODE_ENV = before;
  }
}

// ---------------------------------------------------------------------------
// Task 1: the brand
// ---------------------------------------------------------------------------

describe("trustedHtml(): the brand", () => {
  it("wraps a string without changing it", () => {
    const html = trustedHtml(POST);
    expect(isTrustedHtml(html)).toBe(true);
    expect(String(html)).toBe(POST);
  });

  it("a plain string, or an object shaped like one, is not trusted", () => {
    expect(isTrustedHtml(POST)).toBe(false);
    expect(isTrustedHtml({ html: POST })).toBe(false);
    expect(isTrustedHtml(null)).toBe(false);
  });

  it("refuses anything but a string", () => {
    expect(() => trustedHtml(42 as unknown as string)).toThrow(TypeError);
  });
});

// ---------------------------------------------------------------------------
// Task 1: server rendering through h()
// ---------------------------------------------------------------------------

describe("h(): innerHTML in string mode", () => {
  beforeEach(() => _setSSRStringMode(true));
  afterEach(() => _setSSRStringMode(false));

  it("writes the HTML verbatim inside the element, marked for hydration", () => {
    const html = String(h("article", { class: "prose", innerHTML: trustedHtml(POST) }));
    expect(html).toBe(`<article class="prose" data-fast-html>${POST}</article>`);
  });

  it("a reactive value renders its current HTML and marks the element for binding", () => {
    const body = state(POST);
    const html = String(h("div", { innerHTML: compute(() => trustedHtml(body.value)) }));
    expect(html).toMatch(/^<div data-fast-html data-fast-ev="e\d+">/);
    expect(html).toEndWith(`>${POST}</div>`);
  });

  it("a nullish innerHTML is no prop: the children render", () => {
    expect(String(h("p", { innerHTML: undefined }, "text"))).toBe("<p>text</p>");
  });

  it("the compiled template renders the same markup as h()", () => {
    const template = {
      open: ["<section", ' id="s"', ""],
      names: ["innerHTML", "title"],
      kids: [""],
      close: "</section>",
      shape: [
        "section",
        [
          ["innerHTML", { v: 0 }],
          ["id", "s"],
          ["title", { v: 1 }],
        ],
        [],
      ],
    };
    const compiled = String(
      _ssrElement(template as unknown as Parameters<typeof _ssrElement>[0], trustedHtml(POST), "t"),
    );
    const runtime = String(h("section", { innerHTML: trustedHtml(POST), id: "s", title: "t" }));
    expect(compiled).toBe(runtime);
    expect(compiled).toBe(`<section data-fast-html id="s" title="t">${POST}</section>`);
  });
});

// ---------------------------------------------------------------------------
// Task 1: client creation and reactive replacement
// ---------------------------------------------------------------------------

describe("h(): innerHTML on the client", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("sets the content when it creates the element", () => {
    const el = h("article", { innerHTML: trustedHtml(POST) }) as HTMLElement;
    expect(el.innerHTML).toBe(POST);
    expect(el.hasAttribute("data-fast-html")).toBe(true);
    expect(el.hasAttribute("innerHTML")).toBe(false);
    expect(el.querySelector("em")?.textContent).toBe("two");
  });

  it("a reactive value replaces the content, one write per change", () => {
    const body = state("<p>a</p>");
    const el = h("div", { innerHTML: compute(() => trustedHtml(body.value)) }) as HTMLElement;
    expect(el.innerHTML).toBe("<p>a</p>");
    const writes = countWrites(el);
    body.value = "<p>b</p>";
    expect(el.innerHTML).toBe("<p>b</p>");
    body.value = "<p>c</p>";
    expect(el.innerHTML).toBe("<p>c</p>");
    expect(writes.count).toBe(2);
  });

  it("an update goes through onBeforeRender and onRender", () => {
    const body = state("<i>1</i>");
    let allow = true;
    const rendered: string[] = [];
    const el = h("div", {
      innerHTML: compute(() => trustedHtml(body.value)),
      onBeforeRender: () => allow,
      onRender: () => rendered.push(el.innerHTML),
    }) as HTMLElement;
    body.value = "<i>2</i>";
    expect(rendered).toEqual(["<i>2</i>"]);
    allow = false;
    body.value = "<i>3</i>";
    expect(el.innerHTML).toBe("<i>2</i>");
    expect(rendered).toEqual(["<i>2</i>"]);
  });

  it("the client markup matches the server's", () => {
    const client = (h("div", { id: "x", innerHTML: trustedHtml(POST) }) as HTMLElement).outerHTML;
    _setSSRStringMode(true);
    const server = String(h("div", { id: "x", innerHTML: trustedHtml(POST) }));
    _setSSRStringMode(false);
    expect(client).toBe(server.replace("data-fast-html", 'data-fast-html=""'));
  });
});

// ---------------------------------------------------------------------------
// Task 1: refusals
// ---------------------------------------------------------------------------

describe("h(): innerHTML refusals", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("dev: a plain string is refused on the client and the server", () => {
    expect(() => h("div", { innerHTML: POST })).toThrow(/TrustedHtml/);
    _setSSRStringMode(true);
    try {
      expect(() => h("div", { innerHTML: POST })).toThrow(/TrustedHtml/);
    } finally {
      _setSSRStringMode(false);
    }
  });

  it("dev: a reactive plain string is refused, at creation and on change", () => {
    expect(() => h("div", { innerHTML: compute(() => POST) })).toThrow(/TrustedHtml/);
    const body = state<unknown>(trustedHtml("<p>ok</p>"));
    h("div", { innerHTML: body });
    expect(() => {
      body.value = "<p>raw</p>";
    }).toThrow(/TrustedHtml/);
  });

  it("dev: innerHTML with children is refused on the client and the server", () => {
    expect(() => h("div", { innerHTML: trustedHtml(POST) }, "child")).toThrow(/children/);
    _setSSRStringMode(true);
    try {
      expect(() => h("div", { innerHTML: trustedHtml(POST) }, h("b", null, "x"))).toThrow(
        /children/,
      );
    } finally {
      _setSSRStringMode(false);
    }
  });

  it("dev: a void element cannot take innerHTML", () => {
    expect(() => h("img", { innerHTML: trustedHtml(POST) })).toThrow(/void/);
  });

  const RAW_TEXT = [
    "script",
    "style",
    "textarea",
    "title",
    "xmp",
    "iframe",
    "noembed",
    "noframes",
    "noscript",
    "plaintext",
    "template",
  ];

  it("dev: a raw-text or dangerous element cannot take innerHTML, client and server", () => {
    for (const tag of RAW_TEXT) {
      expect(() => h(tag, { innerHTML: trustedHtml("<b>x</b>") })).toThrow(/cannot take innerHTML/);
      _setSSRStringMode(true);
      try {
        expect(() => h(tag, { innerHTML: trustedHtml("<b>x</b>") })).toThrow(
          /cannot take innerHTML/,
        );
      } finally {
        _setSSRStringMode(false);
      }
    }
  });

  it("production: a raw-text or dangerous element ignores innerHTML", () => {
    withProduction(() => {
      for (const tag of RAW_TEXT) {
        const el = h(tag, { innerHTML: trustedHtml("<b>x</b>") }) as HTMLElement;
        expect(el.innerHTML).toBe("");
        _setSSRStringMode(true);
        try {
          expect(String(h(tag, { innerHTML: trustedHtml("<b>x</b>") }))).toBe(`<${tag}></${tag}>`);
        } finally {
          _setSSRStringMode(false);
        }
      }
    });
  });

  it("production: a plain string inserts nothing and does not throw", () => {
    withProduction(() => {
      const el = h("div", { innerHTML: POST }) as HTMLElement;
      expect(el.innerHTML).toBe("");
      _setSSRStringMode(true);
      try {
        expect(String(h("div", { innerHTML: POST }))).toBe("<div data-fast-html></div>");
      } finally {
        _setSSRStringMode(false);
      }
    });
  });

  it("production: innerHTML wins over children on both sides", () => {
    withProduction(() => {
      const el = h("div", { innerHTML: trustedHtml("<b>x</b>") }, "child") as HTMLElement;
      expect(el.innerHTML).toBe("<b>x</b>");
      _setSSRStringMode(true);
      try {
        expect(String(h("div", { innerHTML: trustedHtml("<b>x</b>") }, "child"))).toBe(
          "<div data-fast-html><b>x</b></div>",
        );
      } finally {
        _setSSRStringMode(false);
      }
    });
  });
});
