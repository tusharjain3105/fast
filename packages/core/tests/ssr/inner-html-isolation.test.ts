import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { compute, For, h, Show, state } from "@fast/core";

import { _resetDynamicIds, Dynamic } from "../../src/dom/dynamic";
import { _renderOutletSSR, Outlet } from "../../src/dom/layout-outlet";
import { hydratePortals } from "../../src/dom/portal";
import { trustedHtml } from "../../src/dom/trusted-html";
import { _setSSR, _setSSRStringMode, isHydrating } from "../../src/reactivity/env";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore, navigate } from "../../src/router/url";
import { hydrateApp } from "../../src/ssr/hydrate";
import { patchDynamicHoles, renderPPRHoles, renderPPRShell } from "../../src/ssr/ppr";
import { renderToString } from "../../src/ssr/render";

// PRD-163 review: content inserted through innerHTML is the app's markup. No Fast
// lookup may match inside it, whatever markers it holds, and the server writes
// Fast's own marker comments in it so no server-side scan can match them either.

let warn: ReturnType<typeof spyOn>;
let error: ReturnType<typeof spyOn>;

beforeEach(() => {
  _setSSR(false);
  _resetDynamicIds();
  warn = spyOn(console, "warn");
  error = spyOn(console, "error");
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
  warn.mockRestore();
  error.mockRestore();
});

function silent(): void {
  expect(warn).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
}

function byTestId(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (el === null) throw new Error(`no [data-testid="${id}"]`);
  return el;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// ---------------------------------------------------------------------------
// Server: Fast's marker comments inside trusted HTML are written inert
// ---------------------------------------------------------------------------

const FAKE_MARKERS =
  "<!--dynamic-hole:d0-->FAKE<!--/dynamic-hole:d0-->" +
  "<!--outlet-1-start--><i>x</i><!--outlet-1-end-->" +
  "<!--fast:c0-->y<!--/fast--><!--show:cf0--><!--/show:cf0:1:0.0.0--><!--r:0.0.0-->";

describe("innerHTML: Fast marker comments in trusted HTML", () => {
  it("the server writes them so no marker scan matches, the visible text unchanged", () => {
    _setSSRStringMode(true);
    let html: string;
    try {
      html = String(h("aside", { innerHTML: trustedHtml(`<p>a</p>${FAKE_MARKERS}`) }));
    } finally {
      _setSSRStringMode(false);
    }
    expect(html).not.toMatch(/<!--\/?(dynamic-hole|outlet|fast|show|r:)/);
    expect(html).toContain("<!-- dynamic-hole:d0-->FAKE<!-- /dynamic-hole:d0-->");
    const parsed = document.createElement("div");
    parsed.innerHTML = html;
    const raw = document.createElement("div");
    raw.innerHTML = `<aside><p>a</p>${FAKE_MARKERS}</aside>`;
    expect(parsed.textContent).toBe(raw.textContent);
  });

  it("other comments and text are written as given", () => {
    const given = "<!-- note --><p>a &lt;!--b</p><!----><!-->";
    _setSSRStringMode(true);
    try {
      expect(String(h("div", { innerHTML: trustedHtml(given) }))).toBe(
        `<div data-fast-html>${given}</div>`,
      );
    } finally {
      _setSSRStringMode(false);
    }
  });

  it("the client writes the same content the server does", () => {
    const el = h("aside", { innerHTML: trustedHtml(FAKE_MARKERS) }) as HTMLElement;
    _setSSRStringMode(true);
    let server: string;
    try {
      server = String(h("aside", { innerHTML: trustedHtml(FAKE_MARKERS) }));
    } finally {
      _setSSRStringMode(false);
    }
    expect(el.outerHTML).toBe(server.replace("data-fast-html", 'data-fast-html=""'));
  });

  it("a PPR render finds only the real hole, not one in trusted HTML", async () => {
    function Page(): Node {
      return h(
        "main",
        null,
        h(Dynamic, null, (() => h("p", null, "REAL")) as unknown as Node),
        // After the real hole, so a match on it would replace the real one.
        h("aside", { innerHTML: trustedHtml(FAKE_MARKERS) }),
      );
    }
    _setSSR(true);
    const holes = await renderPPRHoles(Page);
    _setSSR(false);
    expect(holes.get("d0")).toContain("REAL");
    expect([...holes.values()].join("")).not.toContain("FAKE");
  });
});

// ---------------------------------------------------------------------------
// Client: PPR holes and portals inside trusted HTML are never matched
// ---------------------------------------------------------------------------

describe("innerHTML: holes and portals inside trusted HTML", () => {
  it("patchDynamicHoles() patches the real hole, never one inside trusted HTML", () => {
    document.body.innerHTML =
      '<div id="root"><aside data-fast-html><div data-dynamic-id="d0">fake</div></aside>' +
      '<div data-dynamic-id="d0" id="real"></div></div>';
    patchDynamicHoles(document.getElementById("root") as Element, new Map([["d0", "<b>in</b>"]]));
    expect(document.querySelector("aside")?.innerHTML).toBe('<div data-dynamic-id="d0">fake</div>');
    expect(document.getElementById("real")?.innerHTML).toBe("<b>in</b>");
  });

  it("hydration adopts the real hole after a fake one in trusted HTML", async () => {
    function Hole(): Node {
      const clicks = state(0);
      return h(
        "button",
        { "data-testid": "hole", onClick: () => clicks.value++ },
        compute(() => `hole ${clicks.value}`),
      );
    }
    function Page(): Node {
      return h(
        "section",
        null,
        h("aside", {
          "data-testid": "pasted",
          innerHTML: trustedHtml('<div data-dynamic-id="d0"><b id="fake">fake</b></div>'),
        }),
        h(Dynamic, { fallback: () => h("p", null, "wait") }, (() =>
          h(Hole, null)) as unknown as Node),
      );
    }
    _setSSR(true);
    const shell = await renderPPRShell(Page);
    const holes = await renderPPRHoles(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${shell}</div>`;
    patchDynamicHoles(document.getElementById("root") as Element, holes);
    const fake = document.getElementById("fake");
    const hole = byTestId("hole");
    hydrateApp(Page);
    expect(document.getElementById("fake")).toBe(fake);
    expect(byTestId("pasted").innerHTML).toBe(
      '<div data-dynamic-id="d0"><b id="fake">fake</b></div>',
    );
    expect(byTestId("hole")).toBe(hole);
    hole.click();
    expect(hole.textContent).toBe("hole 1");
    silent();
  });

  it("hydratePortals() moves the real portal, never one inside trusted HTML", () => {
    document.body.innerHTML =
      '<div id="root"><aside data-fast-html><div data-portal="slot"><p id="fake">f</p></div></aside>' +
      '<div data-portal="slot"><p id="moved">m</p></div><div data-portal-target="slot" id="target"></div></div>';
    hydratePortals(document);
    expect(document.querySelector("aside #fake")).not.toBeNull();
    expect(document.getElementById("moved")?.parentElement?.id).toBe("target");
  });

  it("a data-portal that is no valid selector does not stop later portals", () => {
    document.body.innerHTML =
      '<div data-portal="#a["><p id="bad">b</p></div>' +
      '<div data-portal="slot"><p id="moved">m</p></div><div data-portal-target="slot" id="target"></div>';
    expect(() => hydratePortals(document)).not.toThrow();
    expect(document.getElementById("moved")?.parentElement?.id).toBe("target");
  });
});

// ---------------------------------------------------------------------------
// Trusted HTML in a For row, a layout, and nested in trusted HTML
// ---------------------------------------------------------------------------

describe("innerHTML: inside other structures", () => {
  it("in For rows: rows adopt, keep their nodes, and a new row is added", async () => {
    let list: ReturnType<typeof state<string[]>> | null = null;
    function Page(): Node {
      const items = state(["a", "b"]);
      if (isHydrating) list = items;
      return h(
        "ul",
        null,
        For({
          each: items,
          children: (item: string) =>
            h("li", {
              key: item,
              "data-testid": `row-${item}`,
              innerHTML: trustedHtml(`<b>${item}</b><!--r:0.0.0--><!--/for:cf0-->`),
            }) as Node,
        }) as Node,
      );
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const firstBold = byTestId("row-a").querySelector("b");
    hydrateApp(Page as never);
    expect(byTestId("row-a").querySelector("b")).toBe(firstBold);
    (list as unknown as { value: string[] }).value = ["a", "b", "c"];
    await flush();
    expect(byTestId("row-c").innerHTML).toContain("<b>c</b>");
    expect(byTestId("row-a").querySelector("b")).toBe(firstBold);
    expect(document.querySelectorAll("li").length).toBe(3);
    silent();
  });

  it("in a layout: fake outlet comments never take the outlet's place", async () => {
    globalThis.location.href = "http://localhost/";
    _routes.length = 0;
    _reinitUrlStore();
    function Layout({ children }: { children?: Node }): Node {
      return h(
        "div",
        null,
        h("header", {
          "data-testid": "banner",
          innerHTML: trustedHtml("<!--outlet-1-start--><p>banner</p><!--outlet-1-end-->"),
        }),
        h("main", null, children as Node),
      );
    }
    function Home(): Node {
      return h("section", { "data-testid": "home" }, "Home");
    }
    function About(): Node {
      return h("section", { "data-testid": "about" }, "About");
    }
    registerRoutes([
      { path: "/", page: Home, layout: Layout },
      { path: "/about", page: About, layout: Layout },
    ]);
    _setSSR(true);
    const ssr = await renderToString(() =>
      _renderOutletSSR({ layouts: [Layout], page: Home, params: {} }),
    );
    _setSSR(false);
    expect(ssr).toContain("<!-- outlet-1-start--><p>banner</p>");
    // As if the markers had reached the browser raw: the client must still skip them.
    document.body.innerHTML = `<div id="root">${ssr.replaceAll("<!-- outlet", "<!--outlet")}</div>`;
    const banner = byTestId("banner").innerHTML;
    hydrateApp(Outlet);
    navigate("/about");
    await flush();
    expect(document.querySelector('[data-testid="about"]')?.parentElement?.tagName).toBe("MAIN");
    expect(document.querySelector('[data-testid="home"]')).toBeNull();
    expect(byTestId("banner").innerHTML).toBe(banner);
    _routes.length = 0;
  });

  it("nested: trusted HTML holding an element marked as innerHTML is still skipped", async () => {
    let clicks = 0;
    function Page(): Node {
      return h(
        "main",
        null,
        h("aside", {
          innerHTML: trustedHtml(
            '<div data-fast-html><p data-fast-ev="e0" id="fake" data-fast-hydratable="true"><!--fast:c0-->x<!--/fast--></p></div>',
          ),
        }),
        h("button", { id: "real", onClick: () => clicks++ }, "go"),
      );
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Page as never);
    (document.getElementById("fake") as HTMLElement).click();
    expect(clicks).toBe(0);
    (document.getElementById("real") as HTMLElement).click();
    expect(clicks).toBe(1);
    silent();
  });
});

// ---------------------------------------------------------------------------
// Cost: pages without innerHTML pay one query per root per pass
// ---------------------------------------------------------------------------

describe("innerHTML: hydration cost", () => {
  it("looks for innerHTML content once per root, not once per control-flow lookup", async () => {
    function Page(): Node {
      const on = state(true);
      return h(
        "main",
        null,
        ...[1, 2, 3, 4, 5, 6].map(
          (n) =>
            Show({
              when: on,
              children: () => h("p", null, `show ${n}`) as Node,
            }) as unknown as Node,
        ),
      );
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    let lookups = 0;
    const originals = [Element.prototype, Document.prototype, DocumentFragment.prototype].map(
      (proto) => {
        const original = proto.querySelector;
        proto.querySelector = function (this: ParentNode, selector: string): Element | null {
          if (selector === "[data-fast-html]") lookups++;
          return original.call(this, selector);
        } as typeof original;
        return { proto, original };
      },
    );
    try {
      hydrateApp(Page as never);
    } finally {
      for (const { proto, original } of originals) proto.querySelector = original;
    }
    expect(lookups).toBeLessThanOrEqual(2);
    silent();
  });
});

// ---------------------------------------------------------------------------
// Refusals added in review
// ---------------------------------------------------------------------------

describe("innerHTML: bindings and JSON", () => {
  // A <select>: a <textarea> refuses innerHTML before its binding is looked at.
  it("dev: a bound <select> with innerHTML is refused", () => {
    const choice = state("a");
    expect(() => h("select", { "bind:value": choice, innerHTML: trustedHtml("x") })).toThrow(
      /bind:/,
    );
  });

  it("production: the binding wins and innerHTML is ignored, on both sides", () => {
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const text = state("bound");
      const el = h("textarea", {
        "bind:value": text,
        innerHTML: trustedHtml("<b>x</b>"),
      }) as HTMLTextAreaElement;
      expect(el.value).toBe("bound");
      expect(el.hasAttribute("data-fast-html")).toBe(false);
      _setSSRStringMode(true);
      try {
        const html = String(
          h("textarea", { "bind:value": text, innerHTML: trustedHtml("<b>x</b>") }),
        );
        expect(html).toContain(">bound</textarea>");
        expect(html).not.toContain("data-fast-html");
      } finally {
        _setSSRStringMode(false);
      }
    } finally {
      process.env.NODE_ENV = before;
    }
  });

  it("dev: an object that lost its brand in JSON says how to fix it", () => {
    const fromJson = JSON.parse(JSON.stringify(trustedHtml("<b>x</b>"))) as unknown;
    expect(() => h("div", { innerHTML: fromJson })).toThrow(/does not survive JSON/);
  });
});
