import { describe, expect, it } from "bun:test";

import {
  isNavigationPath,
  navigationRequest,
  navigationUrl,
  readNavigationPath,
} from "../../src/router/nav-url";

// PRD-68 round 3: a client navigation asks for a page's partial or loader data
// at its own URL, so the page URL has one answer and can be served natively.

// ---------------------------------------------------------------------------
// Task 2: the client side
// ---------------------------------------------------------------------------

describe("navigationUrl() - the URL a navigation fetches", () => {
  it("puts the page path and query under the prefix for its kind", () => {
    expect(navigationUrl("/articles/a?tab=2", "nav")).toBe("/__fast/nav/articles/a?tab=2");
    expect(navigationUrl("/articles/a?tab=2", "data")).toBe("/__fast/data/articles/a?tab=2");
  });

  it("maps the root, and drops the hash", () => {
    expect(navigationUrl("/", "data")).toBe("/__fast/data/");
    expect(navigationUrl("/x#top", "nav")).toBe("/__fast/nav/x");
  });

  it("takes an absolute href to its path", () => {
    expect(navigationUrl("http://localhost/items/1", "data")).toBe("/__fast/data/items/1");
  });
});

// ---------------------------------------------------------------------------
// Task 2: the server side
// ---------------------------------------------------------------------------

describe("navigationRequest() - the page request a navigation URL stands for", () => {
  function translate(href: string, init?: RequestInit): Request | null {
    const request = new Request(href, init);
    return navigationRequest(request, new URL(request.url));
  }

  it("a data URL becomes the page URL with both navigation headers", () => {
    const page = translate("http://localhost/__fast/data/items/1?tab=x", {
      headers: { cookie: "s=1" },
    });
    expect(page?.url).toBe("http://localhost/items/1?tab=x");
    expect(page?.headers.get("x-fast-nav")).toBe("1");
    expect(page?.headers.get("x-fast-loader")).toBe("1");
    expect(page?.headers.get("cookie")).toBe("s=1");
  });

  it("a nav URL carries X-Fast-Nav alone, whatever the client sent", () => {
    const page = translate("http://localhost/__fast/nav/admin", {
      headers: { "x-fast-loader": "1" },
    });
    expect(page?.url).toBe("http://localhost/admin");
    expect(page?.headers.get("x-fast-nav")).toBe("1");
    expect(page?.headers.has("x-fast-loader")).toBe(false);
  });

  it("the bare prefix is the root page", () => {
    expect(translate("http://localhost/__fast/nav")?.url).toBe("http://localhost/");
    expect(translate("http://localhost/__fast/data/")?.url).toBe("http://localhost/");
  });

  it("a doubled slash stays on this origin", () => {
    expect(new URL(translate("http://localhost/__fast/nav//evil.example/x")?.url ?? "").host).toBe(
      "localhost",
    );
  });

  it("any other URL is not a navigation", () => {
    for (const href of [
      "http://localhost/items/1",
      "http://localhost/__fast/rpc",
      "http://localhost/__fast/navigate",
      "http://localhost/__fast/database",
    ]) {
      expect(translate(href)).toBeNull();
      expect(isNavigationPath(new URL(href).pathname)).toBe(false);
    }
  });

  it("round-trips what the client sends", () => {
    for (const kind of ["nav", "data"] as const) {
      const url = navigationUrl("/a/b?c=d", kind);
      expect(readNavigationPath(new URL(url, "http://localhost").pathname)).toEqual({
        kind,
        path: "/a/b",
      });
      expect(isNavigationPath(new URL(url, "http://localhost").pathname)).toBe(true);
    }
  });
});
