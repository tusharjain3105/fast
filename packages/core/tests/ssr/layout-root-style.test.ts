import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, store } from "@fast/core";

import { _renderOutletSSR, Outlet } from "../../src/dom/layout-outlet";
import { _setSSR } from "../../src/reactivity/env";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore } from "../../src/router/url";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

beforeEach(() => {
  globalThis.location.href = "http://localhost/";
  _routes.length = 0;
  _reinitUrlStore();
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
  _routes.length = 0;
});

// apps/website/routes/_layout.tsx puts the theme's background/color on the
// layout's OUTERMOST element: <div style={rootStyle.value}>. Clicking the
// theme toggle updates the nav and the links but never that div, so the page
// keeps the old background. Reproduced here through the real boot path:
// _renderOutletSSR on the server, hydrateApp(Outlet) on the client.
describe("depth-0 layout: reactive style on the outermost element", () => {
  it("re-applies after hydration when a store changes", async () => {
    const theme = store({ dark: true });

    const Page = () => h("section", null, "page body" as unknown as Node) as Node;

    // Mirrors the website: an inner element that works today, and the outer
    // element that does not, so a partial fix is visible.
    const Layout = ({ children }: { children?: Node }): Node => {
      const rootStyle = compute(() => ({
        minHeight: "100vh",
        background: theme.dark ? "#020617" : "#f8fafc",
      }));
      const navBg = compute(() => (theme.dark ? "#111827" : "#e5e7eb"));
      return h(
        "div",
        // The exact shape the Fast compiler emits for style={rootStyle.value}:
        // a compute wrapping another compute, not the compute itself.
        { id: "layout-root", style: compute(() => rootStyle.value) },
        h("nav", { id: "layout-nav", style: compute(() => ({ background: navBg.value })) }) as Node,
        h("main", null, children as Node) as Node,
      ) as Node;
    };

    registerRoutes([{ path: "/", page: Page, layout: Layout }]);

    _setSSR(true);
    const ssr = await renderToString(() =>
      _renderOutletSSR({ layouts: [Layout], page: Page, params: {} }),
    );
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${ssr}</div>`;

    const rootEl = document.getElementById("layout-root") as HTMLElement;
    const navEl = document.getElementById("layout-nav") as HTMLElement;
    expect(rootEl.style.background).toBe("#020617");
    expect(navEl.style.background).toBe("#111827");

    hydrateApp(Outlet);

    theme.dark = false;
    await new Promise((r) => setTimeout(r, 20));

    // The inner element already works.
    expect(navEl.style.background).toBe("#e5e7eb");
    // The outermost one is the bug.
    expect(rootEl.style.background).toBe("#f8fafc");
  });
});
