import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, state } from "@fast/core";

import { Outlet } from "../../src/dom/layout-outlet";
import { _setSSR } from "../../src/reactivity/env";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore } from "../../src/router/url";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// Page + layout built with h() (no compiler needed). Mirrors the dev fixture.
function CounterPage(): Node {
  const count = state(0);
  return h(
    "section",
    null,
    h("button", { onClick: () => count.value++ }, "inc") as Node,
    h(
      "span",
      null,
      compute(() => `Count: ${count.value}`),
    ) as Node,
  ) as Node;
}

function Layout({ children }: { children?: Node }): Node {
  return h(
    "div",
    null,
    h("nav", null, h("a", { href: "/" }, "Home") as Node) as Node,
    h("main", null, children as Node) as Node,
  ) as Node;
}

beforeEach(() => {
  // happy-dom defaults location to about:blank → url.pathname would be "blank"
  // and matchRoute("/") wouldn't fire. Point it at the route under test.
  globalThis.location.href = "http://localhost/";
  _routes.length = 0;
  _reinitUrlStore();
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
  _routes.length = 0;
});

describe("hydrateApp(Outlet) — dev boot path", () => {
  it("wires page interactivity when hydrating via the router Outlet", async () => {
    registerRoutes([{ path: "/", page: CounterPage, layout: Layout }]);

    // SSR the way the dev server does: Layout({ children: Page() }).
    _setSSR(true);
    const ssr = await renderToString(() => Layout({ children: CounterPage() }));
    _setSSR(false);

    document.body.innerHTML = `<div id="root">${ssr}</div>`;
    expect(document.body.textContent).toContain("Count: 0");

    // Client boot: hydrate via the router Outlet (the dev/prod boot path).
    hydrateApp(Outlet);

    const button = document.body.querySelector("button");
    expect(button).not.toBeNull();
    button?.click();
    await Promise.resolve();

    expect(document.body.textContent).toContain("Count: 1");
  });
});
