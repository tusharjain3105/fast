import { afterEach, describe, expect, it } from "bun:test";

import { _routes, matchRoute, registerRoutes } from "../../src/router/routes";

const Page = () => null as unknown as Node;
afterEach(() => {
  _routes.length = 0;
});

// Reproduced against the running blog app:
//   GET /drafts   -> 200
//   GET /drafts/  -> 404
// Same for the website: /docs is 200, /docs/ is 404. A trailing slash is the
// same resource, and browsers, link checkers and pasted URLs produce them.
describe("router: trailing slashes", () => {
  it("matches a static route with or without a trailing slash", () => {
    registerRoutes([{ path: "/drafts", page: Page }]);
    expect(matchRoute("/drafts")).not.toBeNull();
    expect(matchRoute("/drafts/")).not.toBeNull();
  });

  it("matches a nested static route with a trailing slash", () => {
    registerRoutes([{ path: "/examples/counter", page: Page }]);
    expect(matchRoute("/examples/counter/")).not.toBeNull();
  });

  it("matches a dynamic route with a trailing slash, keeping the param", () => {
    registerRoutes([{ path: "/articles/:slug", page: Page }]);
    expect(matchRoute("/articles/hello")?.params).toEqual({ slug: "hello" });
    expect(matchRoute("/articles/hello/")?.params).toEqual({ slug: "hello" });
  });

  it("still matches the root", () => {
    registerRoutes([{ path: "/", page: Page }]);
    expect(matchRoute("/")).not.toBeNull();
  });

  // An empty final segment is the collection with a trailing slash, not a
  // resource whose id is "". Against the running app, GET /api/articles/
  // returned 200 and the entire collection.
  it("does not treat an empty segment as a dynamic param", () => {
    registerRoutes([
      { path: "/articles", page: Page },
      { path: "/articles/:slug", page: Page },
    ]);
    expect(matchRoute("/articles/")?.route.path).toBe("/articles");
  });
});
