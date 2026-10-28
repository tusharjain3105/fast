// PRD-134: a page or layout may return a string, number, nothing or an array,
// and renders the same on the server, while hydrating and on client navigation.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { registerLifecycle } from "../../src/dom/events";
import { h, SafeHtml } from "../../src/dom/h";
import { _renderOutletSSR, Outlet } from "../../src/dom/layout-outlet";
import { pageResultHtml, pageResultNode } from "../../src/dom/page-result";
import { _resetHmrRegistry, _setHmrEnabled, getInstances } from "../../src/hmr/registry";
import { swapComponent } from "../../src/hmr/swap";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { _routes, registerRoutes, type RouteConfig } from "../../src/router/routes";
import { _reinitUrlStore, navigate } from "../../src/router/url";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

type Comp = ((props: Record<string, unknown>) => unknown) & {
  __fastId?: string;
  __fastSig?: string | null;
};

function hot(fn: (props: Record<string, unknown>) => unknown, id: string): Comp {
  const c = fn as Comp;
  c.__fastId = id;
  c.__fastSig = "none";
  return c;
}

function Layout({ children }: { children?: unknown }): unknown {
  return [h("nav", null, "Nav") as Node, children];
}

// The state script after #root rather than inside it, so textContent reads only the page.
function rootWith(html: string): string {
  const at = html.indexOf("<script");
  return `<div id="root">${html.slice(0, at)}</div>${html.slice(at)}`;
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  globalThis.location.href = "http://localhost/";
  _routes.length = 0;
  _reinitUrlStore();
});

afterEach(() => {
  _setSSR(true);
  _setHmrEnabled(false);
  _resetHmrRegistry();
  document.body.innerHTML = "";
  _routes.length = 0;
});

// ---------------------------------------------------------------------------
// Task 1: normalizing a result
// ---------------------------------------------------------------------------

describe("pageResultHtml(): server markup for a route component's result", () => {
  it("escapes text, renders numbers and bigints, and nothing for booleans and nullish", () => {
    expect(pageResultHtml("<b>&</b>")).toBe("&lt;b&gt;&amp;&lt;/b&gt;");
    expect(pageResultHtml(42)).toBe("42");
    expect(pageResultHtml(0)).toBe("0");
    expect(pageResultHtml(7n)).toBe("7");
    expect(pageResultHtml(true)).toBe("");
    expect(pageResultHtml(false)).toBe("");
    expect(pageResultHtml(null)).toBe("");
    expect(pageResultHtml(undefined)).toBe("");
  });

  it("joins nested arrays in order", async () => {
    const html = await renderToString(
      () =>
        new SafeHtml(
          pageResultHtml([h("p", null, "a") as Node, ["x", [1, null, true]], "<"]),
        ) as unknown as Node,
    );
    expect(html.split("<script")[0]).toBe("<p>a</p>x1&lt;");
  });
});

describe("pageResultNode(): one node for a route component's result", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("returns a node as it is and text for a string, number or bigint", () => {
    const p = document.createElement("p");
    expect(pageResultNode(p)).toBe(p);
    expect(pageResultNode("hi").textContent).toBe("hi");
    expect(pageResultNode(3).textContent).toBe("3");
    expect(pageResultNode(9n).textContent).toBe("9");
  });

  it("nothing: an empty text node, for null, undefined, booleans and empty arrays", () => {
    for (const value of [null, undefined, true, false, [], [null, [false]]]) {
      const node = pageResultNode(value);
      expect(node.nodeType).toBe(Node.TEXT_NODE);
      expect(node.textContent).toBe("");
    }
  });

  it("an array: a fragment of its items in order, nested arrays flattened", () => {
    const node = pageResultNode([h("p", null, "a") as Node, ["x", [2n, null]]]);
    const host = document.createElement("div");
    host.appendChild(node);
    expect(host.innerHTML).toBe("<p>a</p>x2");
  });
});

// ---------------------------------------------------------------------------
// Task 1: SSR, hydration and client navigation
// ---------------------------------------------------------------------------

const PAGES: Record<string, () => unknown> = {
  "/text": () => "Hello <world>",
  "/count": () => 42,
  "/big": () => 10n,
  "/empty": () => null,
  "/yes": () => true,
  "/list": () => [h("p", null, "first") as Node, "second"],
};

describe("_renderOutletSSR(): pages and layouts returning plain values", () => {
  it("SSR mode: each page renders between the outlet anchors", async () => {
    const expected: Record<string, string> = {
      "/text": "Hello &lt;world&gt;",
      "/count": "42",
      "/big": "10",
      "/empty": "",
      "/yes": "",
      "/list": "<p>first</p>second",
    };
    for (const [path, page] of Object.entries(PAGES)) {
      const html = await renderToString(() =>
        _renderOutletSSR({ layouts: [], page: page, params: {} }),
      );
      expect(html.split("<script")[0]).toBe(
        `<!--outlet-0-start-->${expected[path]}<!--outlet-0-end-->`,
      );
    }
  });

  it("SSR mode: a layout returning an array around children", async () => {
    const html = await renderToString(() =>
      _renderOutletSSR({
        layouts: [Layout],
        page: () => "Hi",
        params: {},
      }),
    );
    expect(html.split("<script")[0]).toBe(
      "<!--outlet-0-start--><nav>Nav</nav><!--outlet-1-start-->Hi<!--outlet-1-end--><!--outlet-0-end-->",
    );
  });
});

describe("Outlet: pages and layouts returning plain values on the client", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("client navigation renders what the server renders, inside a layout returning an array", async () => {
    registerRoutes(
      Object.entries(PAGES).map(([path, page]) => ({
        path,
        page: page as RouteConfig["page"],
        layouts: [Layout as RouteConfig["page"]],
      })),
    );
    navigate("http://localhost/text");
    await settle();
    const root = document.createElement("div");
    document.body.appendChild(root);
    root.appendChild(Outlet({}));
    const nav = root.querySelector("nav");

    const expected: Record<string, string> = {
      "/text": "Hello <world>",
      "/count": "42",
      "/big": "10",
      "/empty": "",
      "/yes": "",
      "/list": "firstsecond",
    };
    for (const path of Object.keys(PAGES)) {
      navigate(`http://localhost${path}`);
      await settle();
      expect(root.textContent).toBe(`Nav${expected[path]}`);
      // The layout persists across every page.
      expect(root.querySelector("nav")).toBe(nav);
    }
    expect(root.innerHTML).toContain("<p>first</p>second");
  });

  it("an array page's elements get their mount lifecycle", async () => {
    const mounted: string[] = [];
    const ListPage = (): unknown => {
      const a = h("p", null, "a") as Element;
      const b = h("p", null, "b") as Element;
      registerLifecycle(a, "mount", () => mounted.push("a"));
      registerLifecycle(b, "mount", () => mounted.push("b"));
      return [a, b];
    };
    registerRoutes([
      { path: "/", page: (() => "home") as RouteConfig["page"] },
      { path: "/list", page: ListPage as RouteConfig["page"] },
    ]);
    const root = document.createElement("div");
    document.body.appendChild(root);
    root.appendChild(Outlet({}));
    navigate("http://localhost/list");
    await settle();
    expect(mounted).toEqual(["a", "b"]);
  });

  it("dev hot path: a recorded page may return a string or nothing", async () => {
    _setHmrEnabled(true);
    _resetHmrRegistry();
    registerRoutes([
      { path: "/", page: hot(() => "home text", "routes/index.tsx#Page") as RouteConfig["page"] },
      { path: "/none", page: hot(() => null, "routes/none.tsx#Page") as RouteConfig["page"] },
    ]);
    const root = document.createElement("div");
    document.body.appendChild(root);
    root.appendChild(Outlet({}));
    expect(root.textContent).toBe("home text");

    const outcome = swapComponent("routes/index.tsx#Page", () => ["edited", 1] as never, "none");
    expect(outcome.swapped).toBe(1);
    expect(root.textContent).toBe("edited1");

    navigate("http://localhost/none");
    await settle();
    expect(root.textContent).toBe("");
    expect(swapComponent("routes/none.tsx#Page", () => "now" as never, "none").swapped).toBe(1);
    expect(root.textContent).toBe("now");
  });
});

describe("hydrateApp(Outlet): pages and layouts returning plain values", () => {
  async function serve(path: string): Promise<string> {
    globalThis.location.href = `http://localhost${path}`;
    _reinitUrlStore();
    _setSSR(true);
    const match = _routes.find((r) => r.path === path);
    const html = await renderToString(() =>
      _renderOutletSSR({ layouts: [Layout], page: match?.page, params: {} }),
    );
    _setSSR(false);
    document.body.innerHTML = rootWith(html);
    return document.getElementById("root")?.textContent ?? "";
  }

  it("adopts the server DOM unchanged, then navigates", async () => {
    registerRoutes(
      Object.entries(PAGES).map(([path, page]) => ({
        path,
        page: page as RouteConfig["page"],
        layouts: [Layout as RouteConfig["page"]],
      })),
    );
    const served = await serve("/list");
    hydrateApp(Outlet);
    await settle();
    expect(document.getElementById("root")?.textContent).toBe(served);
    expect(document.body.querySelectorAll("nav")).toHaveLength(1);

    navigate("http://localhost/text");
    await settle();
    expect(document.getElementById("root")?.textContent).toBe("NavHello <world>");
  });

  it("an array page stays interactive after hydration", async () => {
    const Clicker = (): unknown => {
      const count = state(0);
      return [
        h("button", { onClick: () => count.value++ }, "inc") as Node,
        h(
          "span",
          null,
          compute(() => `n${count.value}`),
        ) as Node,
      ];
    };
    registerRoutes([{ path: "/", page: Clicker as RouteConfig["page"] }]);
    _setSSR(true);
    const html = await renderToString(() =>
      _renderOutletSSR({ layouts: [], page: Clicker, params: {} }),
    );
    _setSSR(false);
    document.body.innerHTML = rootWith(html);
    hydrateApp(Outlet);
    expect(document.getElementById("root")?.textContent).toBe("incn0");
    document.body.querySelector("button")?.click();
    await settle();
    expect(document.getElementById("root")?.textContent).toBe("incn1");
  });

  it("dev hot path: a hydrated string page is recorded and swaps in place", async () => {
    _setHmrEnabled(true);
    _resetHmrRegistry();
    registerRoutes([
      {
        path: "/",
        page: hot(() => "served", "routes/index.tsx#Page") as RouteConfig["page"],
        layouts: [Layout as RouteConfig["page"]],
      },
    ]);
    await serve("/");
    hydrateApp(Outlet);
    expect(getInstances("routes/index.tsx#Page")[0]?.nodes.every((n) => n.isConnected)).toBe(true);
    expect(swapComponent("routes/index.tsx#Page", () => "swapped" as never, "none").swapped).toBe(
      1,
    );
    expect(document.getElementById("root")?.textContent).toBe("Navswapped");
  });
});
