import { beforeEach, describe, expect, it } from "bun:test";
import { _routes, matchRoute, registerRoutes } from "../../src/router/routes";

describe("Router Config Matching", () => {
  beforeEach(() => {
    // Clean the registry before each test
    _routes.length = 0;
  });

  it("compiles and matches exact paths", () => {
    registerRoutes([
      { path: "/", page: () => null as any },
      { path: "/about", page: () => null as any },
    ]);

    const matchHome = matchRoute("/");
    expect(matchHome?.route.path).toBe("/");
    expect(matchHome?.params).toEqual({});

    const matchAbout = matchRoute("/about");
    expect(matchAbout?.route.path).toBe("/about");
  });

  it("extracts named parameters", () => {
    registerRoutes([
      { path: "/users/:id", page: () => null as any },
      { path: "/users/:id/posts/:postId", page: () => null as any },
    ]);

    const matchOne = matchRoute("/users/42");
    expect(matchOne?.route.path).toBe("/users/:id");
    expect(matchOne?.params).toEqual({ id: "42" });

    const matchTwo = matchRoute("/users/42/posts/7");
    expect(matchTwo?.params).toEqual({ id: "42", postId: "7" });
  });

  it("respects registration order for routing", () => {
    registerRoutes([
      { path: "/users/new", page: () => "NewUser" as any },
      { path: "/users/:id", page: () => "User" as any },
    ]);

    // "new" shouldn't get swallowed by the generic id matcher if registered first
    const matchExact = matchRoute("/users/new");
    expect((matchExact?.route.page as any)()).toBe("NewUser");

    const matchParam = matchRoute("/users/hello");
    expect((matchParam?.route.page as any)()).toBe("User");
    expect(matchParam?.params.id).toBe("hello");
  });

  it("extracts catch-all array parameter via slug", () => {
    registerRoutes([{ path: "/docs/*", page: () => null as any }]);

    const matchDoc = matchRoute("/docs/getting-started/installation");
    expect(matchDoc?.params.slug).toEqual(["getting-started", "installation"]);
  });

  it("returns null for no match", () => {
    registerRoutes([{ path: "/home", page: () => null as any }]);

    expect(matchRoute("/missing")).toBeNull();
    // Partial matches are forbidden
    expect(matchRoute("/home/extra")).toBeNull();
  });
});
