import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";

import {
  _reinitUrlStore,
  navigate,
  Outlet,
  ProgressBar,
  registerLifecycle,
  registerRoutes,
  searchParam,
  setActivePattern,
  url,
} from "@fast/core";

import { _resetActiveLinkUpdater } from "../../src/dom/active-link";
import { h } from "../../src/dom/h";
import { _renderOutletSSR, _setHardNavigate } from "../../src/dom/layout-outlet";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _resetBootLoaderData } from "../../src/router/loader";
import { readNavigationPath } from "../../src/router/nav-url";
import { _routes } from "../../src/router/routes";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The page href a navigation fetch was for, and which kind of navigation URL it used. */
function fromNavigationUrl(input: string): { href: string; kind: "nav" | "data" | null } {
  const url = new URL(input, "http://localhost/");
  const target = readNavigationPath(url.pathname);
  if (target === null) return { href: input, kind: null };
  return { href: `${target.path}${url.search}`, kind: target.kind };
}

function mount(node: Node): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.appendChild(node);
  return container;
}

function cleanup(container: HTMLElement): void {
  container.remove();
}

function resetRouter(): void {
  _routes.length = 0;
  setActivePattern("");
  // Set location BEFORE reinit so the new singleton reads "http://localhost/"
  if (typeof window !== "undefined") {
    window.location.href = "http://localhost/";
  }
  _reinitUrlStore();
  // Its one url subscription belongs to the store just replaced.
  _resetActiveLinkUpdater();
}

// Simple page components
function AboutPage(): Node {
  const el = document.createElement("div");
  el.className = "page-about";
  el.textContent = "About";
  return el;
}

function ContactPage(): Node {
  const el = document.createElement("div");
  el.className = "page-contact";
  el.textContent = "Contact";
  return el;
}

function UserPage({ id }: { id?: string }): Node {
  const el = document.createElement("div");
  el.className = "page-user";
  el.textContent = `User ${id ?? "?"}`;
  return el;
}

// ---------------------------------------------------------------------------
// PRD Item 1: Outlet — basic rendering
// ---------------------------------------------------------------------------
describe("Outlet: basic rendering", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter();
  });
  afterEach(() => _setSSR(true));

  it("renders matched page component for initial pathname", async () => {
    registerRoutes([{ path: "/about", page: AboutPage }]);
    navigate("http://localhost/about");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);
    expect(container.querySelector(".page-about")).not.toBeNull();
    cleanup(container);
  });

  it("renders nothing when no route matches", () => {
    registerRoutes([{ path: "/about", page: AboutPage }]);
    const outlet = Outlet({});
    const container = mount(outlet);
    // url is http://localhost/ by default, no match
    expect(container.querySelector(".page-about")).toBeNull();
    cleanup(container);
  });

  it("swaps page when pathname changes", async () => {
    registerRoutes([
      { path: "/about", page: AboutPage },
      { path: "/contact", page: ContactPage },
    ]);
    navigate("http://localhost/about");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);
    expect(container.querySelector(".page-about")).not.toBeNull();
    expect(container.querySelector(".page-contact")).toBeNull();

    navigate("http://localhost/contact");
    await Promise.resolve();

    expect(container.querySelector(".page-about")).toBeNull();
    expect(container.querySelector(".page-contact")).not.toBeNull();
    cleanup(container);
  });

  it("Outlet inserts no wrapper element: content adjacent to anchors", () => {
    registerRoutes([{ path: "/about", page: AboutPage }]);
    navigate("http://localhost/about");

    // Must use synchronous navigation for initial test — re-init with target URL
    resetRouter();
    _reinitUrlStore();
    if (typeof window !== "undefined") {
      window.location.href = "http://localhost/about";
    }
    _reinitUrlStore(); // picks up http://localhost/about
    registerRoutes([{ path: "/about", page: AboutPage }]);

    const outlet = Outlet({});
    const container = mount(outlet);

    // The direct children of container should include only comment anchors and content
    // — no extra wrapper div from Outlet itself
    const children = Array.from(container.childNodes);
    const elements = children.filter((n) => n instanceof Element);
    expect(elements.length).toBe(1); // only the AboutPage div
    expect((elements[0] as Element).className).toBe("page-about");
    cleanup(container);
  });

  it("updates url.params via setActivePattern when rendering a dynamic route", async () => {
    registerRoutes([{ path: "/users/:id", page: UserPage }]);
    navigate("http://localhost/users/42");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);

    expect(container.querySelector(".page-user")?.textContent).toBe("User 42");
    cleanup(container);
  });

  it("page returning a string or nothing: renders as text on client navigation", async () => {
    registerRoutes([
      { path: "/about", page: AboutPage },
      { path: "/text", page: () => "Explore" },
      { path: "/count", page: () => 3 },
      { path: "/empty", page: () => null },
    ]);
    navigate("http://localhost/about");
    await Promise.resolve();

    const container = mount(Outlet({}));

    navigate("http://localhost/text");
    await Promise.resolve();
    expect(container.querySelector(".page-about")).toBeNull();
    expect(container.textContent).toBe("Explore");

    navigate("http://localhost/count");
    await Promise.resolve();
    expect(container.textContent).toBe("3");

    navigate("http://localhost/empty");
    await Promise.resolve();
    expect(container.textContent).toBe("");
    cleanup(container);
  });
});

describe("Outlet: SSR page results", () => {
  it("SSR mode: a string page is escaped and a null page renders empty", () => {
    _setSSR(true);
    const text = _renderOutletSSR({
      layouts: [],
      page: () => "<b>hi</b>",
      params: {},
    }) as unknown as { html: string };
    expect(text.html).toBe("<!--outlet-0-start-->&lt;b&gt;hi&lt;/b&gt;<!--outlet-0-end-->");

    const empty = _renderOutletSSR({
      layouts: [],
      page: () => null,
      params: {},
    }) as unknown as { html: string };
    expect(empty.html).toBe("<!--outlet-0-start--><!--outlet-0-end-->");
  });
});

// ---------------------------------------------------------------------------
// PRD Item 2: Layout persistence
// ---------------------------------------------------------------------------
describe("Outlet: layout persistence", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter();
  });
  afterEach(() => _setSSR(true));

  it("fires layout onMount once across multiple page navigations", async () => {
    let layoutMountCount = 0;

    function TrackedLayout({ children }: { children?: Node }): Node {
      const el = document.createElement("div");
      el.className = "layout";
      registerLifecycle(el, "mount", () => layoutMountCount++);
      if (children instanceof Node) el.appendChild(children);
      return el;
    }

    registerRoutes([
      { path: "/about", page: AboutPage, layout: TrackedLayout },
      { path: "/contact", page: ContactPage, layout: TrackedLayout },
    ]);

    navigate("http://localhost/about");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);
    // Outlet fires mount internally during initial render — no manual call needed

    expect(layoutMountCount).toBe(1);

    // Navigate within the same layout — layout should NOT remount
    navigate("http://localhost/contact");
    await Promise.resolve();

    expect(layoutMountCount).toBe(1);
    cleanup(container);
  });

  it("fires layout onUnmount when navigating to a different layout", async () => {
    let unmountCount = 0;

    function LayoutA({ children }: { children?: Node }): Node {
      const el = document.createElement("div");
      el.className = "layout-a";
      registerLifecycle(el, "unmount", () => unmountCount++);
      if (children instanceof Node) el.appendChild(children);
      return el;
    }

    function LayoutB({ children }: { children?: Node }): Node {
      const el = document.createElement("div");
      el.className = "layout-b";
      if (children instanceof Node) el.appendChild(children);
      return el;
    }

    registerRoutes([
      { path: "/a", page: AboutPage, layout: LayoutA },
      { path: "/b", page: ContactPage, layout: LayoutB },
    ]);

    navigate("http://localhost/a");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);

    expect(container.querySelector(".layout-a")).not.toBeNull();

    navigate("http://localhost/b");
    await Promise.resolve();

    expect(unmountCount).toBe(1);
    expect(container.querySelector(".layout-a")).toBeNull();
    expect(container.querySelector(".layout-b")).not.toBeNull();
    cleanup(container);
  });

  it("fires page onMount and onUnmount on each page navigation within same layout", async () => {
    let aboutMountCount = 0;
    let aboutUnmountCount = 0;

    function TrackedAbout(): Node {
      const el = document.createElement("div");
      el.className = "page-about";
      registerLifecycle(el, "mount", () => aboutMountCount++);
      registerLifecycle(el, "unmount", () => aboutUnmountCount++);
      return el;
    }

    function SimpleLayout({ children }: { children?: Node }): Node {
      const el = document.createElement("div");
      el.className = "layout";
      if (children instanceof Node) el.appendChild(children);
      return el;
    }

    registerRoutes([
      { path: "/about", page: TrackedAbout, layout: SimpleLayout },
      { path: "/contact", page: ContactPage, layout: SimpleLayout },
    ]);

    navigate("http://localhost/about");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);

    expect(aboutMountCount).toBe(1);

    navigate("http://localhost/contact");
    await Promise.resolve();

    expect(aboutUnmountCount).toBe(1);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 3: Navigation scenarios
// ---------------------------------------------------------------------------
describe("Outlet: navigation scenarios", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter();
  });
  afterEach(() => _setSSR(true));

  it("scenario 1: param change - same route remounts the page with the new params", async () => {
    let renderCount = 0;

    function CountedUserPage({ id }: { id?: string }): Node {
      renderCount++;
      const el = document.createElement("div");
      el.className = "page-user";
      el.textContent = `User ${id ?? "?"}`;
      return el;
    }

    registerRoutes([{ path: "/users/:id", page: CountedUserPage }]);

    navigate("http://localhost/users/1");
    await Promise.resolve();

    const container = mount(Outlet({}));
    expect(renderCount).toBe(1);

    navigate("http://localhost/users/2");
    await Promise.resolve();

    expect(renderCount).toBe(2);
    expect(container.querySelectorAll(".page-user")).toHaveLength(1);
    expect(container.querySelector(".page-user")?.textContent).toBe("User 2");
    cleanup(container);
  });

  it("query-only change - a page without a loader keeps its instance and state", async () => {
    let renderCount = 0;

    function SearchPage(): Node {
      renderCount++;
      const el = document.createElement("input");
      el.className = "page-search";
      return el;
    }

    registerRoutes([{ path: "/search", page: SearchPage }]);
    navigate("http://localhost/search");
    await Promise.resolve();

    const container = mount(Outlet({}));
    const input = container.querySelector<HTMLInputElement>(".page-search");
    if (input === null) throw new Error("page did not mount");
    input.value = "typed";

    navigate("http://localhost/search?q=x");
    await Promise.resolve();

    expect(renderCount).toBe(1);
    expect(container.querySelector(".page-search")).toBe(input);
    expect(input.value).toBe("typed");
    cleanup(container);
  });

  it("scenario 2: same-layout page change: swaps page, keeps layout", async () => {
    let layoutRenderCount = 0;

    function CountedLayout({ children }: { children?: Node }): Node {
      layoutRenderCount++;
      const el = document.createElement("div");
      el.className = "layout";
      if (children instanceof Node) el.appendChild(children);
      return el;
    }

    registerRoutes([
      { path: "/about", page: AboutPage, layout: CountedLayout },
      { path: "/contact", page: ContactPage, layout: CountedLayout },
    ]);

    navigate("http://localhost/about");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);
    expect(layoutRenderCount).toBe(1);
    expect(container.querySelector(".page-about")).not.toBeNull();

    navigate("http://localhost/contact");
    await Promise.resolve();

    // Layout should NOT re-render
    expect(layoutRenderCount).toBe(1);
    expect(container.querySelector(".page-about")).toBeNull();
    expect(container.querySelector(".page-contact")).not.toBeNull();
    cleanup(container);
  });

  it("scenario 3: different layout: unmounts old layout subtree, mounts new", async () => {
    function LayoutA({ children }: { children?: Node }): Node {
      const el = document.createElement("div");
      el.className = "layout-a";
      if (children instanceof Node) el.appendChild(children);
      return el;
    }

    function LayoutB({ children }: { children?: Node }): Node {
      const el = document.createElement("div");
      el.className = "layout-b";
      if (children instanceof Node) el.appendChild(children);
      return el;
    }

    registerRoutes([
      { path: "/a", page: AboutPage, layout: LayoutA },
      { path: "/b", page: ContactPage, layout: LayoutB },
    ]);

    navigate("http://localhost/a");
    await Promise.resolve();

    const outlet = Outlet({});
    const container = mount(outlet);
    expect(container.querySelector(".layout-a")).not.toBeNull();
    expect(container.querySelector(".layout-b")).toBeNull();

    navigate("http://localhost/b");
    await Promise.resolve();

    expect(container.querySelector(".layout-a")).toBeNull();
    expect(container.querySelector(".layout-b")).not.toBeNull();
    expect(container.querySelector(".page-contact")).not.toBeNull();
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD-110 Task 2: nested layout chains across client navigation
// ---------------------------------------------------------------------------
describe("Outlet: nested layout chains", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter();
  });
  afterEach(() => _setSSR(true));

  const renders: Record<string, number> = {};
  function counted(name: string, isLayout: boolean): (props: { children?: Node }) => Node {
    return ({ children }) => {
      renders[name] = (renders[name] ?? 0) + 1;
      const el = document.createElement("div");
      el.className = name;
      if (isLayout && children instanceof Node) el.appendChild(children);
      return el;
    };
  }

  async function setup(): Promise<HTMLDivElement> {
    for (const key of Object.keys(renders)) delete renders[key];
    const Root = counted("root", true);
    const Nested = counted("nested", true);
    const Deep = counted("deep", true);
    registerRoutes([
      { path: "/nested", page: counted("page-a", false), layouts: [Root, Nested] },
      { path: "/nested/other", page: counted("page-b", false), layouts: [Root, Nested] },
      { path: "/nested/deep", page: counted("page-x", false), layouts: [Root, Nested, Deep] },
      { path: "/outside", page: counted("page-out", false), layouts: [Root] },
    ]);
    navigate("http://localhost/nested");
    await Promise.resolve();
    return mount(Outlet({}));
  }

  async function go(path: string): Promise<void> {
    navigate(`http://localhost${path}`);
    await Promise.resolve();
  }

  it("renders the chain outermost first", async () => {
    const container = await setup();
    expect(container.querySelector(".root > .nested > .page-a")).not.toBeNull();
    cleanup(container);
  });

  it("keeps the shared layouts and adds the deeper one when going down", async () => {
    const container = await setup();
    await go("/nested/deep");
    expect(container.querySelector(".root > .nested > .deep > .page-x")).not.toBeNull();
    expect(renders.root).toBe(1);
    expect(renders.nested).toBe(1);
    expect(renders.deep).toBe(1);
    cleanup(container);
  });

  it("removes the deeper layout when going back up, rendering the page once", async () => {
    const container = await setup();
    await go("/nested/deep");
    await go("/nested/other");
    expect(container.querySelector(".deep")).toBeNull();
    expect(container.querySelector(".root > .nested > .page-b")).not.toBeNull();
    expect(renders["page-b"]).toBe(1);
    expect(renders.nested).toBe(1);
    cleanup(container);
  });

  it("an Outlet whose layout was removed renders nothing on later navigations", async () => {
    const container = await setup();
    await go("/nested/deep");
    await go("/nested/other");
    await go("/nested");
    await go("/outside");
    // Each visit renders its page once; a detached Outlet left behind by the
    // deep layout would render every later page a second time, off screen.
    expect(renders["page-a"]).toBe(2);
    expect(renders["page-b"]).toBe(1);
    expect(renders["page-out"]).toBe(1);
    expect(container.querySelector(".nested")).toBeNull();
    expect(container.querySelector(".root > .page-out")).not.toBeNull();
    expect(renders.root).toBe(1);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 4: <a> tag interception
// ---------------------------------------------------------------------------
describe("h(): <a> tag interception", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter();
  });
  afterEach(() => _setSSR(true));

  it("prevents default and calls navigate for same-origin links", async () => {
    const { h } = await import("@fast/core");

    const anchor = h("a", { href: "/about" }, "About") as HTMLAnchorElement;
    document.body.appendChild(anchor);

    // dispatchEvent returns false when preventDefault() was called on a cancelable event
    const dispatched = anchor.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(dispatched).toBe(false);

    // navigate() sets url.pending synchronously — confirms SPA navigation was triggered
    expect(url.pending).toBe(true);
    anchor.remove();
    await Promise.resolve();
  });

  it("does not intercept external links", async () => {
    const { h } = await import("@fast/core");

    const anchor = h("a", { href: "https://example.com" }, "External") as HTMLAnchorElement;
    document.body.appendChild(anchor);

    let defaultPrevented = false;
    anchor.addEventListener(
      "click",
      (e) => {
        defaultPrevented = e.defaultPrevented;
      },
      true,
    );

    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    // External links are not intercepted — default is NOT prevented
    expect(defaultPrevented).toBe(false);
    anchor.remove();
  });

  it("activeClass applies its class when pathname matches href, and data-active is plain", async () => {
    const { h } = await import("@fast/core");

    navigate("http://localhost/about");
    await Promise.resolve();

    const anchor = h(
      "a",
      { href: "/about", activeClass: "active", "data-active": "true" },
      "About",
    ) as HTMLElement;
    document.body.appendChild(anchor);
    expect(anchor.className).toBe("active");
    expect(anchor.getAttribute("data-active")).toBe("true");

    navigate("http://localhost/contact");
    await Promise.resolve();
    expect(anchor.className).toBe("");
    anchor.remove();
  });
});

// ---------------------------------------------------------------------------
// PRD Item 5: ProgressBar
// ---------------------------------------------------------------------------
describe("ProgressBar: pending state indicator", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter();
  });
  afterEach(() => _setSSR(true));

  it("is hidden initially when url.pending is false", () => {
    const bar = ProgressBar() as HTMLElement;
    document.body.appendChild(bar);
    expect(bar.style.display).toBe("none");
    bar.remove();
  });

  it("shows bar when url.pending becomes true", () => {
    const bar = ProgressBar() as HTMLElement;
    document.body.appendChild(bar);

    navigate("http://localhost/somewhere");
    // Synchronously after navigate(), url.pending === true
    expect(url.pending).toBe(true);
    expect(bar.style.display).toBe("block");
    bar.remove();
  });

  it("hides bar after navigation completes", async () => {
    const bar = ProgressBar() as HTMLElement;
    document.body.appendChild(bar);

    navigate("http://localhost/somewhere");
    expect(bar.style.display).toBe("block");

    await Promise.resolve();
    expect(url.pending).toBe(false);
    expect(bar.style.display).toBe("none");
    bar.remove();
  });

  it("contains a bar element inside the container", () => {
    const container = ProgressBar() as HTMLElement;
    document.body.appendChild(container);
    const bar = container.querySelector(".fast-progress-bar");
    expect(bar).not.toBeNull();
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// PRD-48: paths a middleware covers reach the server
// ---------------------------------------------------------------------------
describe("Outlet - middleware-covered paths", () => {
  const originalFetch = globalThis.fetch;
  let fetched: { href: string; nav: string | null }[] = [];
  let answer: unknown = {};
  let hardNavigations: string[] = [];

  function AdminPage(): Node {
    const el = document.createElement("div");
    el.className = "page-admin-client";
    el.textContent = "Admin rendered in the browser";
    return el;
  }

  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  beforeEach(() => {
    _setSSR(false);
    resetRouter();
    fetched = [];
    hardNavigations = [];
    answer = { html: '<div class="from-server">Admin from the server</div>', state: {} };
    const bootState = document.createElement("script");
    bootState.id = "fast-state";
    bootState.type = "application/json";
    bootState.textContent = JSON.stringify({ __fastMiddlewarePrefixes: ["/admin"] });
    document.body.appendChild(bootState);
    _resetBootState();
    _setHardNavigate((href) => hardNavigations.push(href));
    globalThis.fetch = (async (input: string | URL | Request) => {
      const { href, kind } = fromNavigationUrl(String(input));
      fetched.push({ href, nav: kind === "nav" ? "1" : null });
      return Response.json(answer);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    document.getElementById("fast-state")?.remove();
    _resetBootState();
    _setHardNavigate(null);
    _setSSR(true);
  });

  it("fetches a covered route from the server though it never declared navigation: server", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/admin", page: AdminPage },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/admin");
    await settle();

    expect(fetched).toEqual([{ href: "/admin", nav: "1" }]);
    expect(container.querySelector(".from-server")).not.toBeNull();
    expect(container.querySelector(".page-admin-client")).toBeNull();
    cleanup(container);
  });

  it("refetches a server-nav page when only the query changes", async () => {
    // The server may filter by the query, so the partial it sent is stale.
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/search", page: AboutPage, serverNav: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/search?q=a");
    await settle();
    navigate("http://localhost/search?q=b");
    await settle();

    expect(fetched.map((f) => f.href)).toEqual(["/search?q=a", "/search?q=b"]);
    cleanup(container);
  });

  it("refetches a middleware-covered page when only the query changes", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/admin", page: AdminPage },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/admin?tab=1");
    await settle();
    navigate("http://localhost/admin?tab=2");
    await settle();

    expect(fetched.map((f) => f.href)).toEqual(["/admin?tab=1", "/admin?tab=2"]);
    cleanup(container);
  });

  it("keeps an uncovered route on the zero-round-trip client render", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/about", page: AboutPage },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/about");
    await settle();

    expect(fetched).toEqual([]);
    expect(container.querySelector(".page-about")).not.toBeNull();
    cleanup(container);
  });

  it("performs a real navigation for a redirect instead of swapping a partial in", async () => {
    answer = { redirect: "/login" };
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/admin", page: AdminPage },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/admin");
    await settle();

    expect(hardNavigations).toEqual(["/login"]);
    expect(container.querySelector(".page-admin-client")).toBeNull();
    expect(container.querySelector(".page-contact")).not.toBeNull();
    cleanup(container);
  });

  it("loads the page for real when the server refuses, rather than rendering it in the browser", async () => {
    globalThis.fetch = (async () =>
      Response.json({ ok: false, error: "nope" }, { status: 401 })) as unknown as typeof fetch;
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/admin", page: AdminPage },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/admin");
    await settle();

    expect(hardNavigations).toEqual(["/admin"]);
    expect(container.querySelector(".page-admin-client")).toBeNull();
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD-74: loader routes
// ---------------------------------------------------------------------------
describe("Outlet - loader routes", () => {
  const originalFetch = globalThis.fetch;
  let fetched: { href: string; loader: string | null }[] = [];
  let pending = new Map<string, (body: unknown) => void>();
  let pendingRaw = new Map<string, (response: Response) => void>();
  let hardNavigations: string[] = [];

  function ItemPage(props: { id?: string; data?: { name?: string } }): Node {
    const el = document.createElement("div");
    el.className = "page-item";
    el.textContent = props.data?.name ?? "none";
    return el;
  }

  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  // Under fake timers: microtasks only, since advanceTimersByTime(0) moves Bun's clock by 1 ms.
  async function settleFaked(): Promise<void> {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  }

  beforeEach(() => {
    _setSSR(false);
    resetRouter();
    _resetBootState();
    _resetBootLoaderData();
    fetched = [];
    pending = new Map();
    pendingRaw = new Map();
    hardNavigations = [];
    _setHardNavigate((href) => hardNavigations.push(href));
    globalThis.fetch = ((input: string | URL | Request) => {
      const { href, kind } = fromNavigationUrl(String(input));
      fetched.push({ href, loader: kind === "data" ? "1" : null });
      return new Promise<Response>((resolve) => {
        pending.set(href, (body) => resolve(Response.json(body)));
        pendingRaw.set(href, resolve);
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    _setHardNavigate(null);
    _resetBootState();
    _resetBootLoaderData();
    _setSSR(true);
  });

  it("fetches loader data on navigation and renders the page with it", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    expect(fetched).toEqual([{ href: "/items/1", loader: "1" }]);

    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();
    expect(container.querySelector(".page-item")?.textContent).toBe("one");
    cleanup(container);
  });

  // Review Focus 4: the newest navigation wins, whatever order responses arrive in.
  it("keeps the newest navigation when responses arrive out of order", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/items/2");
    await settle();

    pending.get("/items/2")?.({ data: { name: "two" } });
    await settle();
    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();

    expect(container.querySelectorAll(".page-item")).toHaveLength(1);
    expect(container.querySelector(".page-item")?.textContent).toBe("two");
    cleanup(container);
  });

  it("reruns the loader for a query-only change", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/items/1?tab=x");
    await settle();

    expect(fetched.map((f) => f.href)).toEqual(["/items/1", "/items/1?tab=x"]);

    pending.get("/items/1?tab=x")?.({ data: { name: "tabbed" } });
    await settle();
    expect(container.querySelectorAll(".page-item")).toHaveLength(1);
    expect(container.querySelector(".page-item")?.textContent).toBe("tabbed");
    cleanup(container);
  });

  // PRD-132: a searchParam() write is not a navigation.
  it("keeps the page and fetches nothing when a searchParam() writes the query", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));
    navigate("http://localhost/items/1");
    await settle();
    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();
    const page = container.querySelector(".page-item");

    const tab = searchParam("tab");
    tab.value = "x";
    await Bun.sleep(60);
    await settle();

    expect(url.query.tab).toBe("x");
    expect(window.location.search).toBe("?tab=x");
    expect(fetched.map((f) => f.href)).toEqual(["/items/1"]);
    expect(container.querySelector(".page-item")).toBe(page);
    cleanup(container);
  });

  it("re-runs the loader with the new query for a reload: true write", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));
    navigate("http://localhost/items/1");
    await settle();
    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();

    jest.useFakeTimers();
    try {
      const tab = searchParam("tab", { reload: true });
      tab.value = "x";
      await settleFaked();
      // PRD-135: the loader re-runs with the history call, after the 50 ms throttle.
      jest.advanceTimersByTime(49);
      await settleFaked();
      expect(fetched.map((f) => f.href)).toEqual(["/items/1"]);
      jest.advanceTimersByTime(1);
      await settleFaked();
    } finally {
      jest.useRealTimers();
    }
    await settle();
    expect(fetched.map((f) => f.href)).toEqual(["/items/1", "/items/1?tab=x"]);
    pending.get("/items/1?tab=x")?.({ data: { name: "tabbed" } });
    await settle();
    expect(container.querySelector(".page-item")?.textContent).toBe("tabbed");
    cleanup(container);
  });

  it("Back and Forward over pushed searchParam() writes restore the query without a fetch", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));
    navigate("http://localhost/items/1");
    await settle();
    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();
    const page = container.querySelector(".page-item");
    const moveHistory = async (step: () => void): Promise<void> => {
      step();
      await new Promise((resolve) => setTimeout(resolve, 20));
      await settle();
    };

    const tab = searchParam("tab", { history: "push", throttle: 0 });
    tab.value = "x";
    await settle();
    tab.value = "y";
    await settle();
    await moveHistory(() => window.history.back());
    expect(tab.value).toBe("x");
    await moveHistory(() => window.history.back());
    expect(tab.value).toBeNull();
    await moveHistory(() => window.history.forward());
    expect(tab.value).toBe("x");

    expect(fetched.map((f) => f.href)).toEqual(["/items/1"]);
    expect(container.querySelector(".page-item")).toBe(page);
    cleanup(container);
  });

  it("reload: true typing runs the loader once, when typing stops", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));
    navigate("http://localhost/items/1");
    await settle();
    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();
    const page = container.querySelector(".page-item");

    jest.useFakeTimers();
    try {
      const q = searchParam("q", { default: "", reload: true, debounce: 30 });
      const input = h("input", { "bind:value": q }) as HTMLInputElement;
      for (const text of ["h", "ha", "hat"]) {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await settleFaked();
        expect(url.query.q).toBe(text);
        jest.advanceTimersByTime(20);
      }
      jest.advanceTimersByTime(9);
      await settleFaked();
      expect(fetched.map((f) => f.href)).toEqual(["/items/1"]);
      expect(container.querySelector(".page-item")).toBe(page);
      jest.advanceTimersByTime(1);
      await settleFaked();
    } finally {
      jest.useRealTimers();
    }
    await settle();
    expect(fetched.map((f) => f.href)).toEqual(["/items/1", "/items/1?q=hat"]);
    cleanup(container);
  });

  // Review fix: the href does not change, but the data on screen is for another query.
  it("navigating to the URL a searchParam() write already shows loads its data", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));
    navigate("http://localhost/items/1?page=1");
    await settle();
    pending.get("/items/1?page=1")?.({ data: { name: "page one" } });
    await settle();

    searchParam("page").value = "2";
    await settle();
    navigate("http://localhost/items/1?page=2");
    await settle();
    expect(fetched.map((f) => f.href)).toEqual(["/items/1?page=1", "/items/1?page=2"]);
    pending.get("/items/1?page=2")?.({ data: { name: "page two" } });
    await settle();
    expect(container.querySelector(".page-item")?.textContent).toBe("page two");
    cleanup(container);
  });

  it("a navigation after a searchParam() write runs the loader for its own URL", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));
    navigate("http://localhost/items/1");
    await settle();
    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();

    searchParam("tab").value = "x";
    await settle();
    navigate("http://localhost/items/2?tab=x");
    await settle();
    expect(fetched.map((f) => f.href)).toEqual(["/items/1", "/items/2?tab=x"]);
    cleanup(container);
  });

  // Review fix: a stale load that fails must not hard-navigate over the newer page.
  it("ignores a stale loader fetch that answers 500", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/items/2");
    await settle();

    pending.get("/items/2")?.({ data: { name: "two" } });
    await settle();
    pendingRaw.get("/items/1")?.(new Response("boom", { status: 500 }));
    await settle();

    expect(hardNavigations).toEqual([]);
    expect(container.querySelector(".page-item")?.textContent).toBe("two");
    cleanup(container);
  });

  it("ignores a stale loader fetch that answers a redirect", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/items/2");
    await settle();

    pending.get("/items/2")?.({ data: { name: "two" } });
    await settle();
    pending.get("/items/1")?.({ redirect: "/login" });
    await settle();

    expect(hardNavigations).toEqual([]);
    expect(container.querySelector(".page-item")?.textContent).toBe("two");
    cleanup(container);
  });

  it("follows a redirect from the current loader fetch", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    pending.get("/items/1")?.({ redirect: "/login" });
    await settle();

    expect(hardNavigations).toEqual(["/login"]);
    cleanup(container);
  });

  it("hard-navigates when a server-nav loader route cannot fetch its partial", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true, serverNav: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    pendingRaw.get("/items/1")?.(new Response("not json", { status: 200 }));
    await settle();

    expect(hardNavigations).toEqual(["/items/1"]);
    expect(container.querySelector(".page-item")).toBeNull();
    cleanup(container);
  });

  it("hard-navigates when a server-nav loader route's partial answers error(404)", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true, serverNav: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    pendingRaw.get("/items/1")?.(Response.json({ error: "No such item" }, { status: 404 }));
    await settle();

    expect(hardNavigations).toEqual(["/items/1"]);
    expect(container.querySelector(".page-item")).toBeNull();
    cleanup(container);
  });

  it("ignores a stale middleware-covered partial that is refused", async () => {
    const bootState = document.createElement("script");
    bootState.id = "fast-state";
    bootState.type = "application/json";
    bootState.textContent = JSON.stringify({ __fastMiddlewarePrefixes: ["/items"] });
    document.body.appendChild(bootState);
    _resetBootState();
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/items/2");
    await settle();

    pending.get("/items/2")?.({ html: '<div class="page-item">two</div>', state: {} });
    await settle();
    pendingRaw.get("/items/1")?.(new Response("refused", { status: 403 }));
    await settle();

    expect(hardNavigations).toEqual([]);
    expect(container.querySelector(".page-item")?.textContent).toBe("two");
    cleanup(container);
    bootState.remove();
  });
});
