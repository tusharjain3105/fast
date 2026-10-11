import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import {
  _reinitUrlStore,
  navigate,
  Outlet,
  registerRoutes,
  setActivePattern,
  url,
} from "@fast/core";

import { initRouter } from "../../src/client";
import { _setSSR } from "../../src/reactivity/env";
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
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function DocsPage(): Node {
  const el = document.createElement("div");
  el.className = "page-docs";
  const heading = document.createElement("h2");
  heading.id = "store";
  heading.textContent = "store()";
  el.appendChild(heading);
  return el;
}

function OtherPage(): Node {
  const el = document.createElement("div");
  el.className = "page-other";
  const heading = document.createElement("h2");
  heading.id = "target";
  el.appendChild(heading);
  return el;
}

function LatePage(): Node {
  const el = document.createElement("div");
  el.className = "page-late";
  // Stands in for a page whose content arrives after a fetch.
  setTimeout(() => {
    const heading = document.createElement("h2");
    heading.id = "late";
    el.appendChild(heading);
  }, 20);
  return el;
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

  it("a hash-only history change keeps the page mounted", () => {
    registerRoutes([{ path: "/docs", page: DocsPage }]);
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Outlet({}));
    const page = container.querySelector(".page-docs");
    expect(page).not.toBeNull();

    setLocation("http://localhost/docs#store");
    window.dispatchEvent(new Event("hashchange"));
    setLocation("http://localhost/docs");
    window.dispatchEvent(new Event("popstate"));

    expect(container.querySelector(".page-docs")).toBe(page);
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// FR2: navigating to another page's hash scrolls to it after render
// ---------------------------------------------------------------------------
describe("navigate() — scroll to hash after render", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    _setSSR(false);
    resetRouter("http://localhost/");
    registerRoutes([
      { path: "/other", page: OtherPage },
      { path: "/late", page: LatePage },
      { path: "/docs", page: DocsPage },
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Outlet({}));
  });
  afterEach(() => {
    container.remove();
    _setSSR(true);
  });

  it("scrolls the target into view once the new page renders", async () => {
    const scrolled: Element[] = [];
    const spy = spyOn(Element.prototype, "scrollIntoView").mockImplementation(
      function (this: Element) {
        scrolled.push(this);
      },
    );
    try {
      navigate("/other#target");
      await flush();
      expect(container.querySelector(".page-other")).not.toBeNull();
      expect(scrolled.map((el) => el.id)).toEqual(["target"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("waits for a target that renders late", async () => {
    const scrolled: string[] = [];
    const spy = spyOn(Element.prototype, "scrollIntoView").mockImplementation(
      function (this: Element) {
        scrolled.push(this.id);
      },
    );
    try {
      navigate("/late#late");
      await flush();
      expect(scrolled).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(scrolled).toEqual(["late"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("decodes the hash before looking up the id", async () => {
    const scrolled: string[] = [];
    const spy = spyOn(Element.prototype, "scrollIntoView").mockImplementation(
      function (this: Element) {
        scrolled.push(this.id);
      },
    );
    try {
      const heading = document.createElement("h2");
      heading.id = "größe";
      document.body.appendChild(heading);
      navigate("/docs#gr%C3%B6%C3%9Fe");
      await flush();
      expect(scrolled).toEqual(["größe"]);
      heading.remove();
    } finally {
      spy.mockRestore();
    }
  });

  it("a hash with no matching element — scrolls to the top", async () => {
    const spy = spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      navigate("/other#missing");
      await flush();
      expect(spy).toHaveBeenCalledWith(0, 0);
    } finally {
      spy.mockRestore();
    }
  });

  it("a navigation without a hash — does not scroll", async () => {
    const intoView = spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const toTop = spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      navigate("/other");
      await flush();
      expect(intoView).not.toHaveBeenCalled();
      expect(toTop).not.toHaveBeenCalled();
    } finally {
      intoView.mockRestore();
      toTop.mockRestore();
    }
  });
});
