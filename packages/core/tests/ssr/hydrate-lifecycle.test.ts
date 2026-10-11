import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { compute, h, state } from "@fast/core";

import { fireMountLifecycles } from "../../src/dom/events";
import { _renderOutletSSR, Outlet } from "../../src/dom/layout-outlet";
import { _setSSR } from "../../src/reactivity/env";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore, navigate } from "../../src/router/url";
import { _hydrateInto, hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

async function ssr(factory: () => Node): Promise<string> {
  _setSSR(true);
  const html = await renderToString(factory);
  _setSSR(false);
  return html;
}

async function renderPartial(
  factory: () => Node,
): Promise<{ html: string; state: Record<string, unknown> }> {
  const full = await ssr(factory);
  const m = full.match(/<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/);
  const partialState = m ? JSON.parse(m[1]) : {};
  const html = full.replace(/<script id="fast-state"[\s\S]*?<\/script>/, "");
  return { html, state: partialState };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

let calls: string[] = [];

// Module-level so the hydration re-run reads the same value the server rendered.
const clicks = state(0);

function Nested(): Node {
  return h(
    "section",
    {
      onMount: () => {
        calls.push("outer");
        // Bindings must already be attached: a click has to reach the handler.
        document.querySelector<HTMLButtonElement>('[data-testid="inc"]')?.click();
      },
    },
    h(
      "div",
      {
        onMount: (el: Element) => {
          calls.push(`middle:${el.querySelector("button")?.getAttribute("data-count")}`);
        },
      },
      h(
        "button",
        {
          "data-testid": "inc",
          "data-count": compute(() => String(clicks.value)),
          onClick: () => clicks.value++,
          onMount: () => calls.push("inner"),
        },
        "inc",
      ) as Node,
    ) as Node,
  ) as Node;
}

beforeEach(() => {
  _setSSR(false);
  calls = [];
  clicks.value = 0;
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// Task 1: onMount fires after hydration
// ---------------------------------------------------------------------------

describe("hydrateApp() — onMount after hydration", () => {
  it("fires nested onMount once each, innermost first, after bindings are attached", async () => {
    document.body.innerHTML = `<div id="root">${await ssr(Nested)}</div>`;

    hydrateApp(Nested);

    expect(calls).toEqual(["inner", "middle:0", "outer"]);
    expect(clicks.value).toBe(1);
    await Promise.resolve();
    expect(document.querySelector('[data-testid="inc"]')?.getAttribute("data-count")).toBe("1");
  });

  it("a throwing handler is reported and does not stop the others", async () => {
    function Throws(): Node {
      return h(
        "section",
        { onMount: () => calls.push("outer") },
        h(
          "div",
          {
            onMount: () => {
              throw new Error("boom");
            },
          },
          h("span", { onMount: () => calls.push("inner") }, "x") as Node,
        ) as Node,
      ) as Node;
    }
    document.body.innerHTML = `<div id="root">${await ssr(Throws)}</div>`;
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    try {
      hydrateApp(Throws);
      expect(calls).toEqual(["inner", "outer"]);
      expect(errorSpy).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("_hydrateInto() — onMount after a nav partial", () => {
  it("fires after the partial is inserted into the document", async () => {
    const connected: boolean[] = [];
    function Partial(): Node {
      return h(
        "section",
        { onMount: (el: Element) => connected.push(el.isConnected) },
        h("span", { onMount: (el: Element) => connected.push(el.isConnected) }, "x") as Node,
      ) as Node;
    }
    const { html, state: partialState } = await renderPartial(Partial);
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const frag = tpl.content;
    const host = document.createElement("div");
    document.body.appendChild(host);

    _hydrateInto(
      frag,
      () => void Partial(),
      partialState,
      () => {
        expect(connected).toEqual([]);
        host.appendChild(frag);
      },
    );

    expect(connected).toEqual([true, true]);
  });
});

describe("onMount — no double firing", () => {
  beforeEach(() => {
    globalThis.location.href = "http://localhost/";
    _routes.length = 0;
    _reinitUrlStore();
  });
  afterEach(() => {
    _routes.length = 0;
  });

  it("an element already mounted does not fire again", () => {
    const el = h("div", { onMount: () => calls.push("div") }) as Element;
    document.body.appendChild(el);
    fireMountLifecycles(el);
    fireMountLifecycles(el);
    expect(calls).toEqual(["div"]);
  });

  it("a layout element kept across a navigation fires once", async () => {
    function Layout({ children }: { children?: Node }): Node {
      return h(
        "div",
        { onMount: () => calls.push("layout") },
        h("main", null, children as Node) as Node,
      ) as Node;
    }
    function Home(): Node {
      return h("section", { onMount: () => calls.push("home") }, "home") as Node;
    }
    function About(): Node {
      return h("section", { onMount: () => calls.push("about") }, "about") as Node;
    }
    registerRoutes([
      { path: "/", page: Home, layouts: [Layout] },
      { path: "/about", page: About, layouts: [Layout] },
    ]);
    const html = await ssr(() => _renderOutletSSR({ layouts: [Layout], page: Home, params: {} }));
    document.body.innerHTML = `<div id="root">${html}</div>`;

    hydrateApp(Outlet);
    expect(calls).toEqual(["home", "layout"]);

    navigate("/about");
    await flush();
    expect(document.body.textContent).toContain("about");
    expect(calls).toEqual(["home", "layout", "about"]);
  });
});
