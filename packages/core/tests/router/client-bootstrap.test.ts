import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "@fast/core";

import { bootstrap, h, initRouter, installErrorHandlers, navFetch } from "../../src/client";
import { _setHardNavigate } from "../../src/dom/layout-outlet";

beforeEach(() => {
  _setSSR(false);
  // happy-dom defaults to about:blank (origin "null"); give it a real origin so
  // same-origin link resolution works like a browser.
  // oxlint-disable-next-line typescript/no-explicit-any -- happy-dom test global
  (window as any).happyDOM?.setURL?.("http://localhost/");
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
});

function Page(): Node {
  return h("main", null, "page-content") as Node;
}

// ---------------------------------------------------------------------------
// Task 1: client entry selection
// ---------------------------------------------------------------------------
describe("bootstrap() — entry selection", () => {
  it("client-mounts and appends the page when no server state is present", () => {
    document.body.innerHTML = "";
    const mode = bootstrap(Page);
    expect(mode).toBe("mount");
    expect(document.body.textContent).toContain("page-content");
  });

  it("chooses hydration when <script id=fast-state> is present", () => {
    document.body.innerHTML =
      '<div id="root"><main>page-content</main></div>' +
      '<script id="fast-state" type="application/json">{}</script>';
    const mode = bootstrap(Page);
    expect(mode).toBe("hydrate");
  });
});

// ---------------------------------------------------------------------------
// Task 2: SPA link interception (popstate already handled by the url store)
// ---------------------------------------------------------------------------
describe("initRouter() — link interception", () => {
  function clickAnchor(attrs: Record<string, string>): boolean {
    const a = document.createElement("a");
    for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
    a.textContent = "link";
    document.body.appendChild(a);
    initRouter();
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    a.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("intercepts same-origin links (prevents default)", () => {
    expect(clickAnchor({ href: "/dashboard" })).toBe(true);
  });

  it("does not intercept external links", () => {
    expect(clickAnchor({ href: "https://example.com/x" })).toBe(false);
  });

  it("does not intercept target=_blank links", () => {
    expect(clickAnchor({ href: "/x", target: "_blank" })).toBe(false);
  });

  it("does not intercept download links", () => {
    expect(clickAnchor({ href: "/file.pdf", download: "" })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 4: nav-type fetch helper
// ---------------------------------------------------------------------------
describe("navFetch()", () => {
  it("fetches the page's /__fast/nav URL and returns the parsed partial", async () => {
    let sentUrl = "";
    let sentInit: RequestInit | undefined;
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      sentUrl = String(url);
      sentInit = init;
      return new Response(JSON.stringify({ html: "<p>hi</p>", head: { title: "T" } }), {
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const partial = await navFetch("/page?q=1");
      expect(sentUrl).toBe("/__fast/nav/page?q=1");
      // The URL says what is wanted, so no navigation header rides along.
      expect(sentInit).toBeUndefined();
      expect(partial.html).toBe("<p>hi</p>");
      expect(partial.head?.title).toBe("T");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("follows a middleware redirect with a full page load (PRD-48)", async () => {
    const original = globalThis.fetch;
    const loads: string[] = [];
    _setHardNavigate((href) => loads.push(href));
    globalThis.fetch = (async () =>
      Response.json({ redirect: "/login" })) as unknown as typeof fetch;
    try {
      const partial = await navFetch("/admin");
      expect(loads).toEqual(["/login"]);
      expect(partial.redirect).toBe("/login");
    } finally {
      globalThis.fetch = original;
      _setHardNavigate(null);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 5: global error handling
// ---------------------------------------------------------------------------
describe("installErrorHandlers()", () => {
  it("routes uncaught errors to the handler", () => {
    const seen: string[] = [];
    installErrorHandlers((info) => seen.push(info.message));
    // Construct an error event with a message without relying on the ErrorEvent
    // constructor overload (happy-dom typing differs from lib.dom).
    const event = new Event("error") as Event & { message: string };
    event.message = "kaboom";
    window.dispatchEvent(event);
    expect(seen.some((m) => m.includes("kaboom"))).toBe(true);
  });
});
