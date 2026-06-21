import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import {
  _clearPrefetchRegistry,
  _getPrefetchRegistry,
  registerChunkUrl,
  triggerPrefetch,
} from "../../src/router/prefetch";

// ---------------------------------------------------------------------------
// Task 4: prefetch registry — triggerPrefetch deduplication
// ---------------------------------------------------------------------------
describe("prefetch registry — deduplication", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearPrefetchRegistry();
  });
  afterEach(() => {
    _setSSR(true);
    _clearPrefetchRegistry();
  });

  it("records a route path after the first prefetch call", () => {
    let fetched = 0;
    registerChunkUrl("/about", () => {
      fetched++;
      return Promise.resolve();
    });

    triggerPrefetch("/about");
    expect(_getPrefetchRegistry().has("/about")).toBe(true);
    expect(fetched).toBe(1);
  });

  it("does NOT fetch the same route twice", () => {
    let fetched = 0;
    registerChunkUrl("/about", () => {
      fetched++;
      return Promise.resolve();
    });

    triggerPrefetch("/about");
    triggerPrefetch("/about");
    expect(fetched).toBe(1);
  });

  it("fetches two distinct routes independently", () => {
    let countAbout = 0;
    let countContact = 0;
    registerChunkUrl("/about", () => {
      countAbout++;
      return Promise.resolve();
    });
    registerChunkUrl("/contact", () => {
      countContact++;
      return Promise.resolve();
    });

    triggerPrefetch("/about");
    triggerPrefetch("/contact");
    expect(countAbout).toBe(1);
    expect(countContact).toBe(1);
  });

  it("silently skips unknown routes (no registered chunk)", () => {
    // Should not throw
    expect(() => triggerPrefetch("/unknown")).not.toThrow();
    expect(_getPrefetchRegistry().has("/unknown")).toBe(false);
  });

  it("does nothing in SSR mode", () => {
    _setSSR(true);
    let fetched = 0;
    registerChunkUrl("/about", () => {
      fetched++;
      return Promise.resolve();
    });
    triggerPrefetch("/about");
    expect(fetched).toBe(0);
    _setSSR(false);
  });
});

// ---------------------------------------------------------------------------
// Task 4: <a prefetch> — pointerenter and focus trigger prefetch
// ---------------------------------------------------------------------------
describe("<a prefetch> — DOM interaction", () => {
  beforeEach(() => {
    _setSSR(false);
    _clearPrefetchRegistry();
  });
  afterEach(() => {
    _setSSR(true);
    _clearPrefetchRegistry();
    document.body.innerHTML = "";
  });

  it("pointerenter on <a prefetch> triggers prefetch once", () => {
    let fetched = 0;
    registerChunkUrl("/about", () => {
      fetched++;
      return Promise.resolve();
    });

    // Import h after setting up the environment
    const { h } = require("../../src/dom/h");
    const el = h("a", { href: "/about", prefetch: true }) as HTMLAnchorElement;
    document.body.appendChild(el);

    el.dispatchEvent(new Event("pointerenter", { bubbles: false }));
    expect(fetched).toBe(1);

    // Second event should not re-fetch
    el.dispatchEvent(new Event("pointerenter", { bubbles: false }));
    expect(fetched).toBe(1);
    el.remove();
  });

  it("focus on <a prefetch> triggers prefetch", () => {
    let fetched = 0;
    registerChunkUrl("/contact", () => {
      fetched++;
      return Promise.resolve();
    });

    const { h } = require("../../src/dom/h");
    const el = h("a", { href: "/contact", prefetch: true }) as HTMLAnchorElement;
    document.body.appendChild(el);

    el.dispatchEvent(new Event("focus", { bubbles: false }));
    expect(fetched).toBe(1);
    el.remove();
  });

  it("does NOT prefetch when prefetch attribute is absent", () => {
    let fetched = 0;
    registerChunkUrl("/about", () => {
      fetched++;
      return Promise.resolve();
    });

    const { h } = require("../../src/dom/h");
    const el = h("a", { href: "/about" }) as HTMLAnchorElement;
    document.body.appendChild(el);

    el.dispatchEvent(new Event("pointerenter", { bubbles: false }));
    expect(fetched).toBe(0);
    el.remove();
  });
});
