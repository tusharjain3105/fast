import { beforeEach, describe, expect, it } from "bun:test";

import { matchPath } from "../../src/router/match-path";
import { _routes, matchRoute, registerRoutes } from "../../src/router/routes";

const Page = (): Node => null as unknown as Node;

describe("matchPath() - params", () => {
  it("matches static and :param segments", () => {
    expect(matchPath("/users/:id", "/users/42")).toEqual({ id: "42" });
    expect(matchPath("/users/:id", "/posts/42")).toBeNull();
  });

  it("tolerates one trailing slash and rejects a double slash", () => {
    expect(matchPath("/users/:id", "/users/42/")).toEqual({ id: "42" });
    expect(matchPath("/", "//")).toBeNull();
  });

  it("returns catch-all segments as an array under their name", () => {
    expect(matchPath("/docs/*rest", "/docs/a/b")).toEqual({ rest: ["a", "b"] });
    expect(matchPath("/docs/*", "/docs/a")).toEqual({ slug: ["a"] });
  });

  it("needs at least one segment for a catch-all", () => {
    expect(matchPath("/docs/*rest", "/docs")).toBeNull();
  });

  // Review Focus 1: the server and the browser must agree on the decoded value.
  it("decodes percent-encoded params", () => {
    expect(matchPath("/u/:name", "/u/caf%C3%A9")).toEqual({ name: "café" });
    expect(matchPath("/f/*rest", "/f/a%20b/c")).toEqual({ rest: ["a b", "c"] });
  });

  it("treats a malformed escape as no match rather than throwing", () => {
    expect(matchPath("/u/:name", "/u/%E0%A4%A")).toBeNull();
  });
});

describe("matchRoute() - client matching agrees with matchPath", () => {
  beforeEach(() => {
    _routes.length = 0;
  });

  it("decodes params the way the server does", () => {
    registerRoutes([{ path: "/u/:name", page: Page }]);
    expect(matchRoute("/u/caf%C3%A9")?.params).toEqual({ name: "café" });
  });

  it("returns a named catch-all as an array even for one segment", () => {
    registerRoutes([{ path: "/docs/*rest", page: Page }]);
    expect(matchRoute("/docs/intro")?.params).toEqual({ rest: ["intro"] });
  });
});
