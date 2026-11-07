import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _reinitUrlStore,
  navigate,
  Outlet,
  registerRoutes,
  setActivePattern,
  url,
} from "@fast/core";

import { _loadRouteFor, initRouter } from "../../src/client";
import { _resetActiveLinkUpdater } from "../../src/dom/active-link";
import { _setHardNavigate } from "../../src/dom/layout-outlet";
import { _setSSR } from "../../src/reactivity/env";
import { _clearPrefetchRegistry, triggerPrefetch } from "../../src/router/prefetch";
import {
  _routes,
  type LoadedRoute,
  loadRoute,
  matchRoute,
  routeLoaded,
} from "../../src/router/routes";

// PRD-69: a route registered with `lazy` loads its page and layout modules only when
// it is about to render, so a module-level query() in it runs on that page and no other.

function resetRouter(): void {
  _routes.length = 0;
  setActivePattern("");
  window.location.href = "http://localhost/";
  _reinitUrlStore();
  _resetActiveLinkUpdater();
}

function page(className: string, text = className): () => Node {
  return () => {
    const el = document.createElement("div");
    el.className = className;
    el.textContent = text;
    return el;
  };
}

function layout(className: string): (props: { children?: Node }) => Node {
  return ({ children }) => {
    const el = document.createElement("section");
    el.className = className;
    if (children !== undefined) el.appendChild(children);
    return el;
  };
}

/** A lazy loader the test resolves or rejects by hand, counting its calls. */
interface Deferred {
  load: () => Promise<LoadedRoute>;
  calls: () => number;
  resolve: (loaded: LoadedRoute) => void;
  reject: (error: Error) => void;
}

function deferred(): Deferred {
  let calls = 0;
  let settle: { resolve: (loaded: LoadedRoute) => void; reject: (error: Error) => void } | null =
    null;
  return {
    load: () => {
      calls++;
      return new Promise<LoadedRoute>((resolve, reject) => {
        settle = { resolve, reject };
      });
    },
    calls: () => calls,
    resolve: (loaded) => settle?.resolve(loaded),
    reject: (error) => settle?.reject(error),
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

function mount(node: Node): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.appendChild(node);
  return container;
}

// ---------------------------------------------------------------------------
// Task 1: the registry loads a lazy route once, on demand
// ---------------------------------------------------------------------------
describe("registerRoutes(): lazy routes", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter();
  });
  afterEach(() => _setSSR(true));

  it("matches a lazy route before its modules load, without loading them", () => {
    const about = deferred();
    registerRoutes([{ path: "/about", lazy: about.load }]);
    const match = matchRoute("/about");
    expect(match?.route.path).toBe("/about");
    expect(match === null ? true : routeLoaded(match.route)).toBe(false);
    expect(about.calls()).toBe(0);
  });

  it("a route given its page is loaded from the start", () => {
    registerRoutes([{ path: "/", page: page("home") }]);
    const match = matchRoute("/");
    expect(match === null ? false : routeLoaded(match.route)).toBe(true);
  });

  it("loading fills in the page, title and layouts, and calls the loader once", async () => {
    const about = deferred();
    registerRoutes([{ path: "/about", lazy: about.load }]);
    const route = matchRoute("/about")?.route;
    if (route === undefined) throw new Error("no route");

    const first = loadRoute(route);
    const second = loadRoute(route);
    const Layout = layout("shell");
    const About = page("about");
    about.resolve({ page: About, title: "About", layouts: [Layout] });
    await Promise.all([first, second]);

    expect(about.calls()).toBe(1);
    expect(routeLoaded(route)).toBe(true);
    expect(matchRoute("/about")?.route.page).toBe(About);
    expect(matchRoute("/about")?.route.title).toBe("About");
    expect(matchRoute("/about")?.route.layouts).toEqual([Layout]);
  });

  it("a failed load is retried by the next call", async () => {
    const about = deferred();
    registerRoutes([{ path: "/about", lazy: about.load }]);
    const route = matchRoute("/about")?.route;
    if (route === undefined) throw new Error("no route");

    const failed = loadRoute(route);
    about.reject(new Error("chunk 404"));
    await expect(failed).rejects.toThrow("chunk 404");
    expect(routeLoaded(route)).toBe(false);

    const retried = loadRoute(route);
    about.resolve({ page: page("about") });
    await retried;
    expect(about.calls()).toBe(2);
    expect(routeLoaded(route)).toBe(true);
  });

  it("_loadRouteFor(): loads the route a path matches and reports success", async () => {
    const about = deferred();
    const other = deferred();
    registerRoutes([
      { path: "/about", lazy: about.load },
      { path: "/other", lazy: other.load },
    ]);
    const loading = _loadRouteFor("/about");
    about.resolve({ page: page("about") });
    expect(await loading).toBe(true);
    expect(other.calls()).toBe(0);
  });

  it("_loadRouteFor(): a path no route matches has nothing to load", async () => {
    registerRoutes([{ path: "/about", lazy: deferred().load }]);
    expect(await _loadRouteFor("/nowhere")).toBe(true);
  });

  it("_loadRouteFor(): a load that fails reports false instead of throwing", async () => {
    const about = deferred();
    registerRoutes([{ path: "/about", lazy: about.load }]);
    const originalError = console.error;
    console.error = () => {};
    try {
      const loading = _loadRouteFor("/about");
      about.reject(new Error("chunk 404"));
      expect(await loading).toBe(false);
    } finally {
      console.error = originalError;
    }
  });
});

// ---------------------------------------------------------------------------
// Task 2: the Outlet loads a lazy route on navigation, then renders it
// ---------------------------------------------------------------------------
describe("Outlet: lazy routes", () => {
  let hardNavigations: string[] = [];

  beforeEach(() => {
    _setSSR(false);
    resetRouter();
    hardNavigations = [];
    _setHardNavigate((href) => hardNavigations.push(href));
  });
  afterEach(() => {
    _setHardNavigate(null);
    _setSSR(true);
  });

  it("keeps the current page until the next route's modules load, then renders it", async () => {
    const about = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/about", lazy: about.load },
    ]);
    const container = mount(Outlet({}));
    expect(container.querySelector(".home")).not.toBeNull();

    navigate("http://localhost/about");
    await settle();
    expect(about.calls()).toBe(1);
    expect(container.querySelector(".home")).not.toBeNull();

    about.resolve({ page: page("about") });
    await settle();
    expect(container.querySelector(".home")).toBeNull();
    expect(container.querySelector(".about")).not.toBeNull();
    container.remove();
  });

  it("renders a lazy route's layout chain once loaded", async () => {
    const about = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/about", lazy: about.load },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/about");
    await settle();
    about.resolve({ page: page("about"), layouts: [layout("shell")] });
    await settle();
    expect(container.querySelector(".shell .about")).not.toBeNull();
    container.remove();
  });

  it("a newer navigation wins over a load still on its way", async () => {
    const slow = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/slow", lazy: slow.load },
      { path: "/fast", page: page("fast") },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/slow");
    await settle();
    navigate("http://localhost/fast");
    await settle();
    expect(container.querySelector(".fast")).not.toBeNull();

    slow.resolve({ page: page("slow") });
    await settle();
    expect(container.querySelector(".slow")).toBeNull();
    expect(container.querySelector(".fast")).not.toBeNull();
    expect(url.pathname).toBe("/fast");
    container.remove();
  });

  it("a route whose modules fail to load is loaded by the browser in full", async () => {
    const broken = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/broken", lazy: broken.load },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/broken?x=1");
    await settle();
    broken.reject(new Error("chunk 404"));
    await settle();
    expect(hardNavigations).toEqual(["/broken?x=1"]);
    container.remove();
  });

  it("a failed load under a kept layout is answered with one full load, not one per Outlet", async () => {
    const broken = deferred();
    const Shell = layout("shell");
    registerRoutes([
      { path: "/", page: page("home"), layouts: [Shell] },
      { path: "/broken", lazy: broken.load },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/broken");
    await settle();
    broken.reject(new Error("chunk 404"));
    await settle();
    expect(hardNavigations).toEqual(["/broken"]);
    container.remove();
  });

  it("a route visited a second time does not load again", async () => {
    const about = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/about", lazy: about.load },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/about");
    await settle();
    about.resolve({ page: page("about") });
    await settle();
    navigate("http://localhost/");
    await settle();
    navigate("http://localhost/about");
    await settle();
    expect(about.calls()).toBe(1);
    expect(container.querySelector(".about")).not.toBeNull();
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// PRD-69 review: a first visit fetches the route's code and its data together
// ---------------------------------------------------------------------------
describe("Outlet: a lazy route's data is fetched alongside its modules", () => {
  const originalFetch = globalThis.fetch;
  let fetched: string[] = [];
  let answer = new Map<string, (body: unknown) => void>();

  beforeEach(() => {
    _setSSR(false);
    resetRouter();
    fetched = [];
    answer = new Map();
    _setHardNavigate(() => {});
    globalThis.fetch = ((input: string | URL | Request) => {
      const path = new URL(String(input), "http://localhost/").pathname;
      fetched.push(path);
      return new Promise<Response>((resolve) => {
        answer.set(path, (body) => resolve(Response.json(body)));
      });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    _setHardNavigate(null);
    _setSSR(true);
  });

  function ItemPage(props: { data?: { name?: string } }): Node {
    const el = document.createElement("div");
    el.className = "item";
    el.textContent = props.data?.name ?? "none";
    return el;
  }

  it("a loader route: the data request starts before the modules arrive, and is used", async () => {
    const item = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/items/:id", lazy: item.load, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    expect(item.calls()).toBe(1);
    expect(fetched).toEqual(["/__fast/data/items/1"]);

    item.resolve({ page: ItemPage, layouts: [layout("shell")] });
    await settle();
    expect(container.querySelector(".item")).toBeNull();
    answer.get("/__fast/data/items/1")?.({ data: { name: "one" } });
    await settle();
    expect(container.querySelector(".shell .item")?.textContent).toBe("one");
    expect(fetched).toEqual(["/__fast/data/items/1"]);
    container.remove();
  });

  it("a server-nav route: the partial request starts before the modules arrive, and is used", async () => {
    const served = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/served", lazy: served.load, serverNav: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/served");
    await settle();
    expect(served.calls()).toBe(1);
    expect(fetched).toEqual(["/__fast/nav/served"]);

    answer.get("/__fast/nav/served")?.({ html: '<p class="served">from server</p>', state: {} });
    await settle();
    served.resolve({ page: () => document.createElement("p") });
    await settle();
    expect(container.querySelector(".served")?.textContent).toBe("from server");
    expect(fetched).toEqual(["/__fast/nav/served"]);
    container.remove();
  });

  it("data fetched for a route the visitor left is not reused on the next visit", async () => {
    const item = deferred();
    registerRoutes([
      { path: "/", page: page("home") },
      { path: "/items/:id", lazy: item.load, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/");
    await settle();
    item.resolve({ page: ItemPage });
    await settle();
    navigate("http://localhost/items/1");
    await settle();
    expect(fetched).toEqual(["/__fast/data/items/1", "/__fast/data/items/1"]);
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 2: <a prefetch> fetches a lazy route's code without running it
// ---------------------------------------------------------------------------
describe("triggerPrefetch(): lazy routes", () => {
  function preloads(): string[] {
    return Array.from(document.head.querySelectorAll('link[rel="modulepreload"]')).map(
      (link) => link.getAttribute("href") ?? "",
    );
  }

  beforeEach(() => {
    _setSSR(false);
    resetRouter();
    _clearPrefetchRegistry();
    for (const link of document.head.querySelectorAll('link[rel="modulepreload"]')) link.remove();
  });
  afterEach(() => {
    _clearPrefetchRegistry();
    _setSSR(true);
  });

  it("adds a modulepreload link per module of the route, and runs none of them", () => {
    const article = deferred();
    registerRoutes([
      {
        path: "/articles/:slug",
        lazy: article.load,
        preload: ["/routes/articles/[slug]/index.tsx", "/routes/_layout.tsx"],
      },
    ]);
    triggerPrefetch("/articles/hello?ref=home");
    expect(preloads()).toEqual(["/routes/articles/[slug]/index.tsx", "/routes/_layout.tsx"]);
    expect(article.calls()).toBe(0);
  });

  it("preloads each module once across links to the same route", () => {
    registerRoutes([
      { path: "/articles/:slug", lazy: deferred().load, preload: ["/routes/a.tsx"] },
    ]);
    triggerPrefetch("/articles/one");
    triggerPrefetch("/articles/two");
    expect(preloads()).toEqual(["/routes/a.tsx"]);
  });

  it("a route already loaded is not preloaded", async () => {
    const about = deferred();
    registerRoutes([{ path: "/about", lazy: about.load, preload: ["/routes/about.tsx"] }]);
    const loading = _loadRouteFor("/about");
    about.resolve({ page: page("about") });
    await loading;
    triggerPrefetch("/about");
    expect(preloads()).toEqual([]);
  });

  it("a server-rendered <a prefetch> preloads on hover, through the router", () => {
    registerRoutes([{ path: "/about", lazy: deferred().load, preload: ["/routes/about.tsx"] }]);
    initRouter();
    const link = document.createElement("a");
    link.setAttribute("href", "/about");
    link.setAttribute("prefetch", "true");
    const label = document.createElement("span");
    link.appendChild(label);
    document.body.appendChild(link);
    try {
      label.dispatchEvent(new Event("pointerover", { bubbles: true }));
      expect(preloads()).toEqual(["/routes/about.tsx"]);
    } finally {
      link.remove();
    }
  });

  it("takes the page's nonce, for a policy that lists it", () => {
    const script = document.createElement("script");
    script.setAttribute("nonce", "abc123");
    document.head.appendChild(script);
    try {
      registerRoutes([{ path: "/about", lazy: deferred().load, preload: ["/routes/about.tsx"] }]);
      triggerPrefetch("/about");
      const link = document.head.querySelector('link[rel="modulepreload"]');
      expect(link?.getAttribute("nonce")).toBe("abc123");
    } finally {
      script.remove();
    }
  });
});
