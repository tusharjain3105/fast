import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, state } from "@fast/core";

import { _renderOutletSSR, Outlet } from "../../src/dom/layout-outlet";
import { _setSSR } from "../../src/reactivity/env";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore, navigate } from "../../src/router/url";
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

// ---------------------------------------------------------------------------
// PRD-32.5: Outlet hydration adoption — SPA route-swap on navigation.
// ---------------------------------------------------------------------------

function AboutPage(): Node {
  return h("section", { "data-testid": "about" }, "About page" as unknown as Node) as Node;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("Outlet adoption — SPA navigation after hydration", () => {
  it("adopts server anchors and swaps the page on navigate() without re-rendering the layout", async () => {
    registerRoutes([
      { path: "/", page: CounterPage, layout: Layout },
      { path: "/about", page: AboutPage, layout: Layout },
    ]);

    // SSR through the Outlet helper so the markup carries outlet anchors.
    _setSSR(true);
    const ssr = await renderToString(() =>
      _renderOutletSSR({ layouts: [Layout], page: CounterPage, params: {} }),
    );
    _setSSR(false);

    // The server HTML must contain the adoption anchors at both depths.
    expect(ssr).toContain("<!--outlet-0-start-->");
    expect(ssr).toContain("<!--outlet-1-start-->");

    document.body.innerHTML = `<div id="root">${ssr}</div>`;
    expect(document.body.textContent).toContain("Count: 0");

    // Capture the layout's <nav> node to prove it persists across navigation.
    const navBefore = document.body.querySelector("nav");
    expect(navBefore).not.toBeNull();

    hydrateApp(Outlet);

    // Page interactivity proves adoption wired the existing DOM (not a detached copy).
    document.body.querySelector("button")?.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain("Count: 1");

    // SPA navigate to the second route.
    navigate("/about");
    await flush();

    // Route content swapped in the live DOM…
    expect(document.body.querySelector('[data-testid="about"]')).not.toBeNull();
    // …and the old page's interactive node was torn out (the lingering "Count:"
    // text in #fast-state is the SSR state script, not live page DOM).
    expect(document.body.querySelector("button")).toBeNull();
    // …while the shared layout (and its <nav> node identity) persisted.
    expect(document.body.querySelector("nav")).toBe(navBefore);
  });
});

// ---------------------------------------------------------------------------
// Depth-0 layout hydration: reactive bindings and events inside _layout.tsx.
//
// The Layout fixture above is deliberately inert (a static <nav> link), so the
// tests before this one never exercised interactivity declared in the layout
// itself. Every real app puts something live up there — a nav toggle, a session
// badge, a logout button — and apps/blog (since removed) had to wire its nav imperatively in a
// `typeof window` block to work around this.
// ---------------------------------------------------------------------------

// Module-level so it survives the layout being re-run during hydration, which
// is how a real _layout.tsx holds session/menu state.
const menuOpen = state(false);

function LiveLayout({ children }: { children?: Node }): Node {
  return h(
    "div",
    null,
    h(
      "nav",
      null,
      h("button", { onClick: () => (menuOpen.value = !menuOpen.value) }, "toggle") as Node,
      h(
        "span",
        { "data-testid": "menu-state" },
        compute(() => (menuOpen.value ? "open" : "closed")),
      ) as Node,
    ) as Node,
    h("main", null, children as Node) as Node,
  ) as Node;
}

describe("depth-0 layout hydration", () => {
  beforeEach(() => {
    // Reset as the browser: on the server state() ignores writes (PRD-117).
    _setSSR(false);
    menuOpen.value = false;
  });

  it("activates reactive bindings declared in the layout", async () => {
    registerRoutes([{ path: "/", page: CounterPage, layout: LiveLayout }]);

    _setSSR(true);
    const ssr = await renderToString(() =>
      _renderOutletSSR({ layouts: [LiveLayout], page: CounterPage, params: {} }),
    );
    _setSSR(false);

    document.body.innerHTML = `<div id="root">${ssr}</div>`;
    expect(document.body.querySelector('[data-testid="menu-state"]')?.textContent).toBe("closed");

    hydrateApp(Outlet);

    // A module-level state change must drive the layout's DOM, exactly as it
    // already does for page-level bindings.
    menuOpen.value = true;
    await Promise.resolve();

    expect(document.body.querySelector('[data-testid="menu-state"]')?.textContent).toBe("open");
  });

  it("attaches event handlers declared in the layout", async () => {
    registerRoutes([{ path: "/", page: CounterPage, layout: LiveLayout }]);

    _setSSR(true);
    const ssr = await renderToString(() =>
      _renderOutletSSR({ layouts: [LiveLayout], page: CounterPage, params: {} }),
    );
    _setSSR(false);

    document.body.innerHTML = `<div id="root">${ssr}</div>`;
    hydrateApp(Outlet);

    const navButton = document.body.querySelector("nav button");
    expect(navButton).not.toBeNull();
    (navButton as HTMLElement).click();
    await Promise.resolve();

    expect(menuOpen.value).toBe(true);
    expect(document.body.querySelector('[data-testid="menu-state"]')?.textContent).toBe("open");
  });
});
