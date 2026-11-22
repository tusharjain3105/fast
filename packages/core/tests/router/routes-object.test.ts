import { afterEach, describe, expect, it } from "bun:test";

import { _installRoutes, type _RoutesData, routes } from "../../src/index";

// PRD-161 task 2: the runtime `routes` object, built from the map Fast generates from the
// route scan. Static routes are their URL; a param route is a function of its params.

const MAP: _RoutesData = {
  index: "/",
  about: "/about",
  contactMe: "/contact-me",
  pricing: "/pricing",
  blogs: { index: "/blogs", slug: "/blogs/[slug]" },
  docs: { path: "/docs/[...path]" },
  users: { id: { index: "/users/[id]", posts: { post: "/users/[id]/posts/[post]" } } },
  legacy: "/u/[id]",
  "404Help": "/404-help",
  constructor: "/constructor",
  toString: "/to-string",
  hasOwnProperty: "/has-own-property",
};

// Loose reads: the generated type is not registered in this package's tests.
type RouteFn = (params?: Record<string, unknown>, options?: Record<string, unknown>) => string;
function fn(value: unknown): RouteFn {
  return value as RouteFn;
}

afterEach(() => _installRoutes(null));

// ---------------------------------------------------------------------------
// Task 2: values
// ---------------------------------------------------------------------------

describe("routes: values", () => {
  it("a static route is its URL, nested by folder", () => {
    _installRoutes(MAP);
    expect(routes.index as unknown).toBe("/");
    expect(routes.about as unknown).toBe("/about");
    expect(routes.contactMe as unknown).toBe("/contact-me");
    expect(routes.pricing as unknown).toBe("/pricing");
    expect(routes.blogs.index as unknown).toBe("/blogs");
    expect(routes["404Help"] as unknown).toBe("/404-help");
  });

  it("a param route is a function that fills its params", () => {
    _installRoutes(MAP);
    expect(fn(routes.blogs.slug)({ slug: "hi" })).toBe("/blogs/hi");
    expect(fn(routes.users.id.index)({ id: "7" })).toBe("/users/7");
    expect(fn(routes.users.id.posts.post)({ id: "7", post: "p1" })).toBe("/users/7/posts/p1");
    expect(fn(routes.legacy)({ id: "ann" })).toBe("/u/ann");
  });

  it("a catch-all takes an array, one segment per element", () => {
    _installRoutes(MAP);
    expect(fn(routes.docs.path)({ path: ["a", "b"] })).toBe("/docs/a/b");
    expect(fn(routes.docs.path)({ path: ["only"] })).toBe("/docs/only");
  });

  it("an unknown key reads undefined once the map is in", () => {
    _installRoutes(MAP);
    expect((routes as Record<string, unknown>).abuot).toBeUndefined();
  });

  it("installing a new map replaces the keys on the same object", () => {
    const before = routes;
    _installRoutes(MAP);
    _installRoutes({ index: "/", added: "/added" });
    expect(routes).toBe(before);
    expect((routes as Record<string, unknown>).added).toBe("/added");
    expect((routes as Record<string, unknown>).about).toBeUndefined();
    expect(Object.keys(routes).sort()).toEqual(["added", "index"]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: no prototype
// ---------------------------------------------------------------------------

describe("routes: own keys only", () => {
  it("routes named constructor, toString and hasOwnProperty are URLs", () => {
    _installRoutes(MAP);
    expect(routes.constructor as unknown).toBe("/constructor");
    expect(routes.toString as unknown).toBe("/to-string");
    expect(routes.hasOwnProperty as unknown).toBe("/has-own-property");
  });

  it("no inherited key reads as a route", () => {
    _installRoutes({ index: "/", blogs: { index: "/blogs" } });
    const top = routes as Record<string, unknown>;
    const blogs = routes.blogs as Record<string, unknown>;
    for (const key of ["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__"]) {
      expect(top[key]).toBeUndefined();
      expect(blogs[key]).toBeUndefined();
    }
    expect(Object.getPrototypeOf(routes.blogs)).toBeNull();
  });

  it("lists its routes as own keys", () => {
    _installRoutes(MAP);
    expect(Object.keys(routes.blogs).sort()).toEqual(["index", "slug"]);
    expect(Object.hasOwn(routes, "about")).toBe(true);
    expect("about" in routes).toBe(true);
  });

  it("is read-only", () => {
    _installRoutes(MAP);
    expect(() => {
      (routes as Record<string, unknown>).about = "/elsewhere";
    }).toThrow();
    expect(() => {
      (routes.blogs as Record<string, unknown>).index = "/elsewhere";
    }).toThrow();
    expect(routes.about as unknown).toBe("/about");
    expect(routes.blogs.index as unknown).toBe("/blogs");
  });
});

// ---------------------------------------------------------------------------
// Task 2: encoding
// ---------------------------------------------------------------------------

describe("routes: encoding", () => {
  it("encodes each param with encodeURIComponent", () => {
    _installRoutes(MAP);
    expect(fn(routes.blogs.slug)({ slug: "a b/c?d#e&f" })).toBe("/blogs/a%20b%2Fc%3Fd%23e%26f");
    expect(fn(routes.blogs.slug)({ slug: "café" })).toBe("/blogs/caf%C3%A9");
  });

  it("encodes each catch-all element, keeping the slashes between them", () => {
    _installRoutes(MAP);
    expect(fn(routes.docs.path)({ path: ["a/b", "c d"] })).toBe("/docs/a%2Fb/c%20d");
  });

  it("static values are the raw routed path, not re-encoded", () => {
    _installRoutes({ spaced: "/a%20b", plain: "/über" });
    expect((routes as Record<string, unknown>).spaced).toBe("/a%20b");
    expect((routes as Record<string, unknown>).plain).toBe("/über");
  });
});

// ---------------------------------------------------------------------------
// Task 2: query and hash
// ---------------------------------------------------------------------------

describe("routes: query and hash", () => {
  it("appends the query and the hash", () => {
    _installRoutes(MAP);
    const href = fn(routes.blogs.slug)({ slug: "hi" }, { query: { ref: "nav" }, hash: "comments" });
    expect(href).toBe("/blogs/hi?ref=nav#comments");
  });

  it("repeats a key for an array and skips null and undefined", () => {
    _installRoutes(MAP);
    const href = fn(routes.blogs.slug)(
      { slug: "hi" },
      { query: { tag: ["a", "b"], page: 2, draft: false, gone: null, unset: undefined } },
    );
    expect(href).toBe("/blogs/hi?tag=a&tag=b&page=2&draft=false");
  });

  it("encodes query keys and values", () => {
    _installRoutes(MAP);
    const href = fn(routes.blogs.slug)({ slug: "hi" }, { query: { "a b": "c&d=e" } });
    expect(href).toBe("/blogs/hi?a+b=c%26d%3De");
  });

  it("adds no ? for an empty query and no # for an empty hash", () => {
    _installRoutes(MAP);
    const slug = fn(routes.blogs.slug);
    expect(slug({ slug: "hi" }, { query: {}, hash: "" })).toBe("/blogs/hi");
    expect(slug({ slug: "hi" }, { query: { gone: null } })).toBe("/blogs/hi");
  });

  it("takes a hash with or without its #", () => {
    _installRoutes(MAP);
    expect(fn(routes.blogs.slug)({ slug: "hi" }, { hash: "#top" })).toBe("/blogs/hi#top");
  });
});

// ---------------------------------------------------------------------------
// Task 2: missing params
// ---------------------------------------------------------------------------

describe("routes: missing params", () => {
  it("refuses a missing param, naming it and the route", () => {
    _installRoutes(MAP);
    expect(() => fn(routes.blogs.slug)({})).toThrow(/\/blogs\/\[slug\].*slug/);
    expect(() => fn(routes.blogs.slug)()).toThrow(/slug/);
    expect(() => fn(routes.users.id.posts.post)({ id: "7" })).toThrow(/post/);
  });

  it("refuses an empty param, which would build a URL no route matches", () => {
    _installRoutes(MAP);
    expect(() => fn(routes.blogs.slug)({ slug: "" })).toThrow(/slug/);
  });

  it("refuses a catch-all that is not a non-empty array", () => {
    _installRoutes(MAP);
    expect(() => fn(routes.docs.path)({ path: [] })).toThrow(/path/);
    expect(() => fn(routes.docs.path)({ path: "a/b" })).toThrow(/path/);
  });

  it("refuses a param that is not a string", () => {
    _installRoutes(MAP);
    expect(() => fn(routes.blogs.slug)({ slug: 5 })).toThrow(/slug/);
  });
});

// ---------------------------------------------------------------------------
// Task 2: no map, or switched off
// ---------------------------------------------------------------------------

describe("routes: without a map", () => {
  it("throws a clear error when read before Fast loads the map", () => {
    expect(() => routes.about).toThrow(/routes\.about.*not loaded/);
  });

  it("names the switch when fast.config.ts turns the object off", () => {
    _installRoutes(false);
    expect(() => routes.about).toThrow(/routes\.about.*typedObject: false/);
  });

  it("stays inert for symbol and then reads, so inspecting or awaiting it does not throw", () => {
    expect(() => String(Object.prototype.toString.call(routes))).not.toThrow();
    expect((routes as Record<string, unknown>).then).toBeUndefined();
    _installRoutes(false);
    expect((routes as Record<string, unknown>).then).toBeUndefined();
  });
});
