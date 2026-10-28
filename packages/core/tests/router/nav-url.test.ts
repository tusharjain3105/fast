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

  it("takes an absolute same-origin href to its path", () => {
    expect(navigationUrl("http://localhost/items/1", "data")).toBe("/__fast/data/items/1");
  });

  it("leaves a cross-origin href as it is", () => {
    expect(navigationUrl("https://other.example/items/1?a=b", "data")).toBe(
      "https://other.example/items/1?a=b",
    );
    expect(navigationUrl("http://localhost:8080/x", "nav")).toBe("http://localhost:8080/x");
  });
});

// ---------------------------------------------------------------------------
// Task 2: the server side
// ---------------------------------------------------------------------------

describe("navigationRequest() - the page request a navigation URL stands for", () => {
  function translate(href: string, init?: RequestInit): Request | Response | null {
    const request = new Request(href, init);
    return navigationRequest(request, new URL(request.url));
  }
  function pageFor(href: string, init?: RequestInit): Request | null {
    const answer = translate(href, init);
    // Other test files install happy-dom's globals, so the class is checked by shape.
    return answer === null || "status" in answer ? null : answer;
  }

  it("a data URL becomes the page URL with both navigation headers", () => {
    const page = pageFor("http://localhost/__fast/data/items/1?tab=x", {
      // Authorization rather than Cookie: happy-dom, installed by other test files,
      // drops the headers a browser forbids page script to set.
      headers: { authorization: "Bearer s" },
    });
    expect(page?.url).toBe("http://localhost/items/1?tab=x");
    expect(page?.headers.get("x-fast-nav")).toBe("1");
    expect(page?.headers.get("x-fast-loader")).toBe("1");
    expect(page?.headers.get("authorization")).toBe("Bearer s");
  });

  it("a nav URL carries X-Fast-Nav alone, whatever the client sent", () => {
    const page = pageFor("http://localhost/__fast/nav/admin", {
      headers: { "x-fast-loader": "1" },
    });
    expect(page?.url).toBe("http://localhost/admin");
    expect(page?.headers.get("x-fast-nav")).toBe("1");
    expect(page?.headers.has("x-fast-loader")).toBe(false);
  });

  it("the bare prefix is the root page", () => {
    expect((translate("http://localhost/__fast/nav") as Request).url).toBe("http://localhost/");
    expect((translate("http://localhost/__fast/data/") as Request).url).toBe("http://localhost/");
  });

  it("a doubled slash stays on this origin", () => {
    expect(
      new URL((translate("http://localhost/__fast/nav//evil.example/x") as Request).url).host,
    ).toBe("localhost");
  });

  it("any method but GET and HEAD is refused with 405", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const answer = translate("http://localhost/__fast/data/items/1", { method });
      expect(answer).toBeInstanceOf(Response);
      const refused = answer as Response;
      expect(refused.status).toBe(405);
      expect(refused.headers.get("allow")).toBe("GET, HEAD");
    }
    expect(translate("http://localhost/__fast/nav/x", { method: "HEAD" })).toBeInstanceOf(Request);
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
