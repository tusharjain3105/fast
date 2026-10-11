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

  beforeEach(() => {
    _setSSR(false);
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
  // Outlets left by earlier tests stay subscribed, so every pending fetch is answered.
  let responders: ((body: unknown) => void)[] = [];
  function respond(body: unknown): void {
    for (const answer of responders) answer(body);
    responders = [];
  }
  let container: HTMLDivElement;
  let scroll: ScrollLog;

  beforeEach(() => {
    _setSSR(false);
    resetRouter("http://localhost/");
    _resetBootState();
    _resetBootLoaderData();
    _setHardNavigate(() => {});
    responders = [];
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        responders.push((body) => resolve(Response.json(body)));
      })) as unknown as typeof fetch;
    registerRoutes([
      { path: "/", page: OldPage },
      { path: "/server", page: NewPage, serverNav: true },
      { path: "/loaded", page: NewPage, loader: true },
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

    respond({ html: '<div class="page-new"><h2 id="shared"></h2></div>', state: {} });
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
      respond(
        route === "/loaded"
          ? { data: {} }
          : { html: '<div class="page-new"><h2 id="shared"></h2></div>', state: {} },
      );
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
});
