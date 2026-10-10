import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { beforeEach, describe, expect, it, spyOn } from "bun:test";

import {
  _reinitUrlStore,
  createUrlStore,
  matchPath,
  navigate,
  setActivePattern,
  url,
} from "@fast/core";

import { _setSSR } from "../../src/reactivity/env";

describe("Router Core — Fast.url", () => {
  // Reset SSR state and pattern before each test
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
    _reinitUrlStore();
    if (typeof window !== "undefined") {
      window.location.href = "http://localhost/";
    }
  });

  describe("Initialization and popstate", () => {
    it("initializes to window.location.href on client", () => {
      _setSSR(false);
      const { store: u } = createUrlStore();
      expect(u.href).toBe("http://localhost/"); // we set this in beforeEach
      expect(u.pending).toBe(false);
      expect(u.from).toBe(null);
      expect(u.to).toBe(null);
    });

    it("creates a new store properly initialized on server", () => {
      _setSSR(true);
      const { store: u } = createUrlStore("http://example.com/server");
      expect(u.href).toBe("http://example.com/server");
    });

    it("updates href on popstate event (singleton only)", () => {
      _setSSR(false);
      // Only the singleton store receives popstate listeners.

      // happy-dom allows mutting window.location.href, but the event is what matters
      window.location.href = "http://example.com/new-path";
      window.dispatchEvent(new Event("popstate"));

      expect(url.href).toBe("http://example.com/new-path");
    });
  });

  describe("Computed Properties (pathname, hash, query)", () => {
    it("pathname computes correctly", () => {
      const { store: u, _state } = createUrlStore("http://example.com/about?q=1#sec");
      expect(u.pathname).toBe("/about");

      _state.href = "http://example.com/contact";
      expect(u.pathname).toBe("/contact");
    });

    it("hash computes correctly and reacts to changes", () => {
      const { store: u, _state } = createUrlStore("http://example.com/page#top");
      expect(u.hash).toBe("#top");

      _state.href = "http://example.com/page";
      expect(u.hash).toBe(""); // Missing hash is empty string, not undefined
    });

    it("query computes correctly into an object", () => {
      const { store: u, _state } = createUrlStore("http://example.com/?a=1&b=2");
      expect(u.query).toEqual({ a: "1", b: "2" });

      // Multi-value uses the last occurrence (URLSearchParams default)
      _state.href = "http://example.com/?a=1&a=2";
      expect(u.query).toEqual({ a: "2" });

      _state.href = "http://example.com/";
      expect(u.query).toEqual({});
    });
  });

  describe("Pattern Matching and params", () => {
    it("params decodes a percent-encoded segment as matchPath does", () => {
      const { store: u } = createUrlStore("http://example.com/u/caf%C3%A9");
      setActivePattern("/u/:id");
      expect(u.params).toEqual({ id: "café" });
      expect(u.params).toEqual(matchPath("/u/:id", "/u/caf%C3%A9") ?? {});
    });

    it("params fills a catch-all as matchPath does", () => {
      const { store: u } = createUrlStore("http://example.com/docs/a/b");
      setActivePattern("/docs/*slug");
      expect(u.params).toEqual({ slug: ["a", "b"] });
    });

    it("params matches a trailing slash as matchPath does", () => {
      const { store: u } = createUrlStore("http://example.com/u/x/");
      setActivePattern("/u/:id");
      expect(u.params).toEqual({ id: "x" });
    });

    it("params is empty on a mismatch", () => {
      const { store: u } = createUrlStore("http://example.com/posts/123");
      setActivePattern("/users/:id");
      expect(u.params).toEqual({});
    });

    it("params computed property reacts to pathname and _activePattern changes", () => {
      const { store: u, _state } = createUrlStore("http://example.com/users/99");

      // Initial default is empty active pattern
      expect(u.params).toEqual({});

      setActivePattern("/users/:id");
      expect(u.params).toEqual({ id: "99" });

      _state.href = "http://example.com/users/42";
      expect(u.params).toEqual({ id: "42" });
    });
  });

  describe("Navigation State", () => {
    it("navigating mutates from, to, and pending, then resolves", async () => {
      _setSSR(false);

      // We test the global 'url' and 'navigate' functions since navigate imports the global.
      // Mock the pushState to avoid messing up the test runner location too much if possible
      const pushStateSpy = spyOn(window.history, "pushState");

      const initialHref = url.href;
      const target = "http://localhost/new-page";

      navigate(target);

      // Synchronously after navigate, pending is true
      expect(url.pending).toBe(true);
      expect(url.from).toBe(initialHref);
      expect(url.to).toBe(target);

      // The mock navigate resolves in a microtask
      await Promise.resolve();

      expect(url.pending).toBe(false);
      expect(url.from).toBe(null);
      expect(url.to).toBe(null);
      expect(url.href).toBe(target);
      expect(pushStateSpy).toHaveBeenCalledWith({}, "", target);
    });
  });
});
