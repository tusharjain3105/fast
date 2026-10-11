// PRD-46 — hot-swapping the page you are actually looking at.
//
// This is the case a developer hits first: open a fresh project, edit the page
// component, save. It went through neither path the registry covered.
//
// A page component never reaches h(): the router calls it directly. And the
// hydration path builds no DOM at all, so even a registered instance would hold
// node boundaries that are not in the document. The outlet anchors the server
// already emits are the boundary, so the instance takes its nodes from the live
// range between them.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _renderOutletSSR, Outlet } from "../../src/dom/layout-outlet";
import { _resetHmrRegistry, _setHmrEnabled, getInstances } from "../../src/hmr/registry";
import { swapComponent } from "../../src/hmr/swap";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore } from "../../src/router/url";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

type Comp = ((props: Record<string, unknown>) => Node) & {
  __fastId?: string;
  __fastSig?: string | null;
};

function tag(fn: (props: Record<string, unknown>) => Node, id: string, sig: string | null): Comp {
  const c = fn as Comp;
  c.__fastId = id;
  c.__fastSig = sig;
  return c;
}

const PAGE_ID = "routes/page.tsx#Page";

/** A page with one state(), the shape the scaffolder generates. */
function page(label: string): Comp {
  return tag(
    () => {
      const count = state(0);
      return h(
        "section",
        null,
        h("button", { onClick: () => count.value++ }, "inc") as Node,
        h(
          "span",
          null,
          compute(() => `${label}${count.value}`),
        ) as Node,
      ) as Node;
    },
    PAGE_ID,
    "state:count",
  );
}

function Layout({ children }: { children?: Node }): Node {
  return h("div", null, h("main", null, children as Node) as Node) as Node;
}

beforeEach(() => {
  globalThis.location.href = "http://localhost/";
  _routes.length = 0;
  _reinitUrlStore();
  _setHmrEnabled(true);
  _resetHmrRegistry();
});

afterEach(() => {
  _setHmrEnabled(false);
  _resetHmrRegistry();
  _setSSR(true);
  document.body.innerHTML = "";
  _routes.length = 0;
});

/** Server-render a page through the outlet, then hydrate it like the dev boot. */
async function serveAndHydrate(Page: Comp): Promise<void> {
  registerRoutes([{ path: "/", page: Page, layout: Layout }]);
  _setSSR(true);
  const ssr = await renderToString(() =>
    _renderOutletSSR({ layouts: [Layout], page: Page, params: {} }),
  );
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${ssr}</div>`;
  hydrateApp(Outlet);
}

describe("a server-rendered page", () => {
  it("is registered after hydration, with nodes that are in the document", async () => {
    await serveAndHydrate(page("count "));

    const [instance] = getInstances(PAGE_ID);
    expect(instance).toBeDefined();
    expect(instance?.nodes.length).toBeGreaterThan(0);
    // Detached nodes are the failure this exists to catch: a swap against them
    // replaces DOM nobody can see and reports success.
    expect(instance?.nodes.every((n) => n.isConnected)).toBe(true);
  });

  it("records the signals the page created while hydrating", async () => {
    await serveAndHydrate(page("count "));
    expect(getInstances(PAGE_ID)[0]?.signals.length).toBe(1);
  });

  it("swaps in place, carrying the value the user put there", async () => {
    await serveAndHydrate(page("count "));

    document.body.querySelector("button")?.click();
    document.body.querySelector("button")?.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain("count 2");

    const outcome = swapComponent(PAGE_ID, page("EDITED "), "state:count");
    expect(outcome.swapped).toBe(1);
    expect(document.body.textContent).toContain("EDITED 2");
  });

  it("leaves the layout alone, so only the page is replaced", async () => {
    await serveAndHydrate(page("count "));
    const main = document.body.querySelector("main");

    swapComponent(PAGE_ID, page("EDITED "), "state:count");

    // Same layout element, not a rebuilt one: a page edit must not tear down
    // the shell around it.
    expect(document.body.querySelector("main")).toBe(main);
    expect(main?.textContent).toContain("EDITED");
  });

  it("stays interactive after the swap", async () => {
    await serveAndHydrate(page("count "));
    swapComponent(PAGE_ID, page("EDITED "), "state:count");

    document.body.querySelector("button")?.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain("EDITED 1");
  });

  it("can be swapped twice, so a second save still works", async () => {
    await serveAndHydrate(page("count "));
    expect(swapComponent(PAGE_ID, page("ONE "), "state:count").swapped).toBe(1);
    expect(swapComponent(PAGE_ID, page("TWO "), "state:count").swapped).toBe(1);
    expect(document.body.textContent).toContain("TWO 0");
  });
});
