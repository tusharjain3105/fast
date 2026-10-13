import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import {
  _reinitUrlStore,
  compute,
  navigate,
  Outlet,
  registerRoutes,
  setActivePattern,
  url,
} from "@fast/core";

import { initRouter } from "../../src/client";
import { _setHardNavigate } from "../../src/dom/layout-outlet";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _cancelHashScroll } from "../../src/router/hash-scroll";
import { _resetBootLoaderData } from "../../src/router/loader";
import { readNavigationPath } from "../../src/router/nav-url";
import { _routes } from "../../src/router/routes";

function setLocation(href: string): void {
  // oxlint-disable-next-line typescript/no-explicit-any -- happy-dom test global
  (window as any).happyDOM?.setURL?.(href);
}

function resetRouter(href: string): void {
  _routes.length = 0;
  setActivePattern("");
  setLocation(href);
  _reinitUrlStore();
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ScrollLog {
  /** The page class of each element scrolled into view, e.g. "page-new#shared". */
  intoView: string[];
  toTop: number;
  restore: () => void;
}

function watchScroll(): ScrollLog {
  const log: ScrollLog = { intoView: [], toTop: 0, restore: () => {} };
  const intoView = spyOn(Element.prototype, "scrollIntoView").mockImplementation(
    function (this: Element) {
      const page = this.closest("[class^='page-']")?.className ?? "?";
      log.intoView.push(`${page}#${this.id}`);
    },
  );
  const toTop = spyOn(window, "scrollTo").mockImplementation(() => {
    log.toTop += 1;
  });
  log.restore = () => {
    intoView.mockRestore();
    toTop.mockRestore();
  };
  return log;
}

function pageWith(className: string, id: string): () => Node {
  return () => {
    const el = document.createElement("div");
    el.className = className;
    const heading = document.createElement("h2");
    heading.id = id;
    el.appendChild(heading);
    return el;
  };
}

const DocsPage = pageWith("page-docs", "store");
const OldPage = pageWith("page-old", "shared");
const NewPage = pageWith("page-new", "shared");

function LatePage(): Node {
  const el = document.createElement("div");
  el.className = "page-late";
  return el;
}

// happy-dom holds an observer's callback only through a WeakRef, so a GC between
// observe() and the mutation silently drops it: the late-target tests then fail
// at random under load. Pins each callback for the test's length, so the real
// MutationObserver still delivers the mutations.
function pinMutationObservers(): () => void {
  const RealObserver = globalThis.MutationObserver;
  const RealWeakRef = globalThis.WeakRef;
  const pinned: object[] = [];
  class PinningObserver extends RealObserver {
    override observe(target: Node, options?: MutationObserverInit): void {
      globalThis.WeakRef = class extends RealWeakRef<object> {
        constructor(value: object) {
          super(value);
          pinned.push(value);
        }
      } as unknown as WeakRefConstructor;
      try {
        super.observe(target, options);
      } finally {
        globalThis.WeakRef = RealWeakRef;
      }
    }
  }
  globalThis.MutationObserver = PinningObserver;
  return () => {
    globalThis.MutationObserver = RealObserver;
    pinned.length = 0;
  };
}

// Stands in for content a page renders after it mounts. Added by hand, not on a
// timer, so a slow run cannot reorder it against the test's own steps. Outlets
// left by earlier tests render detached copies, so the one in the document is used.
async function addLateTarget(
  parent: Element | null = document.querySelector(".page-late"),
): Promise<void> {
  const heading = document.createElement("h2");
  heading.id = "late";
  parent?.appendChild(heading);
  await flush();
  heading.remove();
}

// ---------------------------------------------------------------------------
// FR1: same-page hash links are left to the browser
// ---------------------------------------------------------------------------
describe("initRouter() — same-page hash links", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter("http://localhost/docs");
  });
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  function clickAnchor(href: string): boolean {
    const a = document.createElement("a");
    a.setAttribute("href", href);
    document.body.appendChild(a);
    initRouter();
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    a.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("a bare #id link — not intercepted", () => {
    expect(clickAnchor("#store")).toBe(false);
  });

  it("a /same-path#id link — not intercepted", () => {
    expect(clickAnchor("/docs#store")).toBe(false);
  });

  it("a link to another page with a hash — still intercepted", () => {
    expect(clickAnchor("/other#target")).toBe(true);
  });

  it("a same-path link with a different query and a hash — still intercepted", () => {
    expect(clickAnchor("/docs?tab=2#store")).toBe(true);
  });

  it("a same-path link without a hash — still intercepted", () => {
    expect(clickAnchor("/docs")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// FR1 + FR3: url.hash follows the browser's hash changes
// ---------------------------------------------------------------------------
describe("url — hashchange", () => {
  beforeEach(() => {
    _setSSR(false);
    resetRouter("http://localhost/docs");
  });
  afterEach(() => _setSSR(true));

  it("updates url.hash on hashchange", () => {
    setLocation("http://localhost/docs#store");
    window.dispatchEvent(new Event("hashchange"));
    expect(url.hash).toBe("#store");
    expect(url.pathname).toBe("/docs");
  });

  it("a hashchange alone notifies url.hash readers and keeps the page mounted", () => {
    registerRoutes([{ path: "/docs", page: DocsPage }]);
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Outlet({}));
    const page = container.querySelector(".page-docs");
    expect(page).not.toBeNull();

    const seen: string[] = [];
    const hash = compute(() => url.hash);
    hash.subscribe((value) => seen.push(value));

    setLocation("http://localhost/docs#store");
    window.dispatchEvent(new Event("hashchange"));

    expect(seen).toEqual(["#store"]);
    expect(container.querySelector(".page-docs")).toBe(page);
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// FR2: a navigation with a hash scrolls once the new page is in the DOM
// ---------------------------------------------------------------------------
describe("navigate() — hash scroll on a client route", () => {
  let container: HTMLDivElement;
  let scroll: ScrollLog;
  let unpin: () => void;

  beforeEach(() => {
    _setSSR(false);
    unpin = pinMutationObservers();
    resetRouter("http://localhost/");
    registerRoutes([
      { path: "/", page: OldPage },
      { path: "/new", page: NewPage },
      { path: "/late", page: LatePage },
      { path: "/docs", page: DocsPage },
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Outlet({}));
    scroll = watchScroll();
  });
  afterEach(() => {
    scroll.restore();
    _cancelHashScroll();
    container.remove();
    unpin();
    _setSSR(true);
  });

  it("scrolls to the new page's target, not the old page's", async () => {
    expect(container.querySelector(".page-old")).not.toBeNull();
    navigate("/new#shared");
    await flush();
    expect(scroll.intoView).toEqual(["page-new#shared"]);
    expect(scroll.toTop).toBe(0);
  });

  it("decodes the hash before looking up the id", async () => {
    const heading = document.createElement("h2");
    heading.id = "größe";
    document.body.appendChild(heading);
    navigate("/docs#gr%C3%B6%C3%9Fe");
    await flush();
    expect(scroll.intoView).toEqual(["?#größe"]);
    heading.remove();
  });

  it("a hash with no matching element — scrolls to the top once the page mounts", async () => {
    navigate("/new#missing");
    await flush();
    expect(scroll.toTop).toBe(1);
    expect(scroll.intoView).toEqual([]);
  });

  it("a navigation without a hash — does not scroll", async () => {
    navigate("/new");
    await flush();
    expect(scroll.intoView).toEqual([]);
    expect(scroll.toTop).toBe(0);
  });

  it("a hash-only navigate() on the same page — scrolls without a remount", async () => {
    navigate("/docs");
    await flush();
    const page = container.querySelector(".page-docs");
    navigate("/docs#store");
    await flush();
    expect(container.querySelector(".page-docs")).toBe(page);
    expect(scroll.intoView).toEqual(["page-docs#store"]);
  });

  it("waits for a target that renders after the page mounts", async () => {
    navigate("/late#late");
    await flush();
    expect(scroll.intoView).toEqual([]);
    await addLateTarget();
    expect(scroll.intoView).toEqual(["page-late#late"]);
  });

  for (const [name, fire] of [
    ["wheel", () => window.dispatchEvent(new Event("wheel"))],
    ["touchmove", () => window.dispatchEvent(new Event("touchmove"))],
    ["keydown", () => window.dispatchEvent(new Event("keydown"))],
    ["pointerdown", () => window.dispatchEvent(new Event("pointerdown"))],
    ["popstate", () => window.dispatchEvent(new Event("popstate"))],
    [
      "hashchange",
      () => {
        // A same-page hash click moves the URL before the browser reports it.
        setLocation("http://localhost/late#elsewhere");
        window.dispatchEvent(new Event("hashchange"));
      },
    ],
  ] as const) {
    it(`a ${name} during the wait — drops the late scroll`, async () => {
      navigate("/late#late");
      await flush();
      fire();
      await addLateTarget();
      expect(scroll.intoView).toEqual([]);
    });
  }

  it("a later navigation during the wait — drops the late scroll", async () => {
    navigate("/late#late");
    await flush();
    navigate("/docs");
    await flush();
    // On the live page, so only the dropped wait keeps it from being scrolled to.
    await addLateTarget(document.body);
    expect(scroll.intoView).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// FR2: server-rendered and loader pages arrive after a fetch
// ---------------------------------------------------------------------------
describe("navigate() — hash scroll on fetched pages", () => {
  const originalFetch = globalThis.fetch;
  // Outlets left by earlier tests stay subscribed, so every pending fetch for a
  // path is answered, not just the latest.
  interface Pending {
    path: string;
    resolve: (response: Response) => void;
    reject: (error: Error) => void;
  }
  let pending: Pending[] = [];
  // A navigation fetches the page's /__fast/nav or /__fast/data URL; tests name the page.
  function pagePathOf(input: string): string {
    const pathname = new URL(input, "http://localhost").pathname;
    return readNavigationPath(pathname)?.path ?? pathname;
  }
  function settle(path: string | null, answer: (entry: Pending) => void): void {
    for (const entry of pending) if (path === null || entry.path === path) answer(entry);
    pending = pending.filter((entry) => path !== null && entry.path !== path);
  }
  function respond(body: unknown, path: string | null = null): void {
    settle(path, (entry) => entry.resolve(Response.json(body)));
  }
  function fail(path: string | null = null): void {
    settle(path, (entry) => entry.reject(new Error("offline")));
  }
  const PARTIAL = { html: '<div class="page-new"><h2 id="shared"></h2></div>', state: {} };
  let releaseGuard: () => void = () => {};
  let container: HTMLDivElement;
  let scroll: ScrollLog;

  beforeEach(() => {
    _setSSR(false);
    resetRouter("http://localhost/");
    _resetBootState();
    _resetBootLoaderData();
    _setHardNavigate(() => {});
    pending = [];
    globalThis.fetch = ((input: string | URL | Request) =>
      new Promise<Response>((resolve, reject) => {
        pending.push({
          path: pagePathOf(String(input)),
          resolve,
          reject,
        });
      })) as unknown as typeof fetch;
    registerRoutes([
      { path: "/", page: OldPage },
      { path: "/server", page: NewPage, serverNav: true },
      { path: "/loaded", page: NewPage, loader: true },
      { path: "/client", page: pageWith("page-client", "other") },
      {
        path: "/guarded",
        page: NewPage,
        guard: () =>
          new Promise<undefined>((resolve) => {
            releaseGuard = () => resolve(undefined);
          }),
      },
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Outlet({}));
    scroll = watchScroll();
  });
  afterEach(() => {
    scroll.restore();
    _cancelHashScroll();
    container.remove();
    globalThis.fetch = originalFetch;
    _setHardNavigate(null);
    _resetBootState();
    _resetBootLoaderData();
    _setSSR(true);
  });

  it("a server-nav page — no scroll while the partial is in flight, then its own target", async () => {
    navigate("/server#shared");
    await flush();
    expect(container.querySelector(".page-old")).not.toBeNull();
    expect(scroll.intoView).toEqual([]);
    expect(scroll.toTop).toBe(0);

    respond(PARTIAL);
    await wait(30);
    expect(container.querySelector(".page-new")).not.toBeNull();
    expect(scroll.intoView).toEqual(["page-new#shared"]);
    expect(scroll.toTop).toBe(0);
  });

  it("a loader page — no scroll while the data is in flight, then its own target", async () => {
    navigate("/loaded#shared");
    await flush();
    expect(container.querySelector(".page-old")).not.toBeNull();
    expect(scroll.intoView).toEqual([]);
    expect(scroll.toTop).toBe(0);

    respond({ data: {} });
    await wait(30);
    expect(container.querySelector(".page-new")).not.toBeNull();
    expect(scroll.intoView).toEqual(["page-new#shared"]);
    expect(scroll.toTop).toBe(0);
  });

  // A user who starts scrolling while the page loads has taken over.
  for (const [route, type] of [
    ["/loaded", "wheel"],
    ["/loaded", "touchmove"],
    ["/loaded", "keydown"],
    ["/loaded", "pointerdown"],
    ["/server", "wheel"],
  ] as const) {
    it(`a ${type} while ${route} is in flight — no scroll when the page arrives`, async () => {
      navigate(`${route}#shared`);
      await flush();
      window.dispatchEvent(new Event(type));
      respond(route === "/loaded" ? { data: {} } : PARTIAL);
      await wait(30);
      expect(container.querySelector(".page-new")).not.toBeNull();
      expect(scroll.intoView).toEqual([]);
      expect(scroll.toTop).toBe(0);
    });
  }

  it("input before a navigation starts — does not cancel its scroll", async () => {
    window.dispatchEvent(new Event("wheel"));
    navigate("/loaded#shared");
    await flush();
    respond({ data: {} });
    await wait(30);
    expect(scroll.intoView).toEqual(["page-new#shared"]);
  });

  it("input while an async route guard runs — cancels the scroll", async () => {
    navigate("/guarded#shared");
    await flush();
    window.dispatchEvent(new Event("wheel"));
    releaseGuard();
    await flush();
    expect(container.querySelector(".page-new")).not.toBeNull();
    expect(scroll.intoView).toEqual([]);
  });

  it("a failed server-nav fetch — the client fallback page gets the scroll", async () => {
    navigate("/server#shared");
    await flush();
    fail();
    await wait(30);
    expect(container.querySelector(".page-new")).not.toBeNull();
    expect(scroll.intoView).toEqual(["page-new#shared"]);
  });

  it("a fetched page overtaken by a client page — only the client page scrolls", async () => {
    navigate("/loaded#shared");
    await flush();
    navigate("/client#other");
    await flush();
    expect(scroll.intoView).toEqual(["page-client#other"]);
    respond({ data: {} }, "/loaded");
    await wait(30);
    expect(container.querySelector(".page-client")).not.toBeNull();
    expect(scroll.intoView).toEqual(["page-client#other"]);
  });

  it("two overlapping fetched pages — the stale answer neither renders nor scrolls", async () => {
    navigate("/loaded#shared");
    await flush();
    navigate("/server#shared");
    await flush();
    respond({ data: {} }, "/loaded");
    await wait(30);
    expect(container.querySelector(".page-old")).not.toBeNull();
    expect(scroll.intoView).toEqual([]);
    respond(PARTIAL, "/server");
    await wait(30);
    expect(scroll.intoView).toEqual(["page-new#shared"]);
  });

  // Mid-fetch the address bar already shows the new URL over the old page, so a
  // second click on the same link must not be left to the browser.
  it("a click on the loading page's own hash link mid-fetch — intercepted", async () => {
    navigate("/loaded#shared");
    await flush();
    const anchor = document.createElement("a");
    anchor.setAttribute("href", "/loaded#shared");
    document.body.appendChild(anchor);
    initRouter();
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    anchor.dispatchEvent(event);
    anchor.remove();
    expect(event.defaultPrevented).toBe(true);

    await flush();
    expect(scroll.intoView).toEqual([]);
    respond({ data: {} });
    await wait(30);
    expect(scroll.intoView).toEqual(["page-new#shared"]);
  });
});

// ---------------------------------------------------------------------------
// FR2: nested layouts, and apps that render without an Outlet
// ---------------------------------------------------------------------------
describe("navigate() — hash scroll under a nested layout", () => {
  let container: HTMLDivElement;
  let scroll: ScrollLog;

  function Shell({ children }: { children?: Node }): Node {
    const el = document.createElement("div");
    el.className = "shell";
    if (children) el.appendChild(children);
    return el;
  }

  beforeEach(() => {
    _setSSR(false);
    resetRouter("http://localhost/");
    registerRoutes([
      { path: "/", page: OldPage },
      { path: "/a", layouts: [Shell], page: pageWith("page-a", "shared") },
      { path: "/b", layouts: [Shell], page: pageWith("page-b", "shared") },
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Outlet({}));
    scroll = watchScroll();
  });
  afterEach(() => {
    scroll.restore();
    _cancelHashScroll();
    container.remove();
    _setSSR(true);
  });

  it("into a layout from outside it — scrolls to the page inside the new layout", async () => {
    navigate("/a#shared");
    await flush();
    expect(container.querySelector(".shell .page-a")).not.toBeNull();
    expect(scroll.intoView).toEqual(["page-a#shared"]);
  });

  it("between pages of one layout — scrolls to the new page's target", async () => {
    navigate("/a");
    await flush();
    navigate("/b#shared");
    await flush();
    expect(container.querySelector(".shell .page-b")).not.toBeNull();
    expect(scroll.intoView).toEqual(["page-b#shared"]);
  });
});

describe("navigate() — hash scroll without an Outlet", () => {
  let scroll: ScrollLog;

  beforeEach(() => {
    _setSSR(false);
    resetRouter("http://localhost/");
    scroll = watchScroll();
  });
  afterEach(() => {
    scroll.restore();
    _cancelHashScroll();
    document.body.innerHTML = "";
    _setSSR(true);
  });

  it("scrolls to the target once the href is written", async () => {
    const page = pageWith("page-solo", "solo")();
    document.body.appendChild(page);
    navigate("/anywhere#solo");
    await flush();
    expect(scroll.intoView).toEqual(["page-solo#solo"]);
  });

  it("a missing target — scrolls to the top", async () => {
    navigate("/anywhere#missing");
    await flush();
    expect(scroll.toTop).toBe(1);
  });
});
