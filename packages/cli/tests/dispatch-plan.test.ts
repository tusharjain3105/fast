import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { matchPath } from "../../core/src/router/match-path";
import {
  apiResponse,
  bunMatchFor,
  bunRoutePattern,
  decideApi,
  isStaticPattern,
  isThenable,
  listFiles,
  paramsFromBun,
  patternsOverlap,
  plainPathname,
  planPath,
} from "../src/dispatch-plan";
import type { RouteEntry } from "../src/route-table";

// PRD-68: the dispatch decision, shared by dev (per request) and `fast start`
// (once per path at startup).

function entry(path: string, extra: Partial<RouteEntry> = {}): RouteEntry {
  return {
    path,
    file: `routes${path}.ts`,
    files: [],
    hasPage: false,
    hasLoader: false,
    socketFile: undefined,
    navigation: undefined,
    methods: {},
    ...extra,
  };
}

const TABLE: RouteEntry[] = [
  entry("/json", { methods: { GET: "routes/json.ts" } }),
  entry("/echo", { methods: { POST: "routes/echo.ts" } }),
  entry("/both", { hasPage: true, methods: { GET: "routes/both.ts", DELETE: "routes/both.ts" } }),
  entry("/page", { hasPage: true }),
  entry("/users/:id", { methods: { GET: "routes/users/[id].ts" } }),
  entry("/live", { socketFile: "routes/live.ts" }),
];
const PAGES = TABLE.filter((e) => e.hasPage);
const html = (): "html" => "html";
const api = (): "api" => "api";

// ---------------------------------------------------------------------------
// planPath and decideApi
// ---------------------------------------------------------------------------

describe("planPath() - what the table says about a pathname", () => {
  it("finds the first matching entry and its params", () => {
    const plan = planPath(TABLE, PAGES, "/users/42");
    expect(plan.entry?.path).toBe("/users/:id");
    expect(plan.params).toEqual({ id: "42" });
    expect(plan.hasPage).toBe(false);
    expect(plan.allow).toEqual(["GET", "HEAD"]);
  });

  it("a GET handler adds HEAD to the Allow list, other methods alone do not", () => {
    expect(planPath(TABLE, PAGES, "/json").allow).toEqual(["GET", "HEAD"]);
    expect(planPath(TABLE, PAGES, "/echo").allow).toEqual(["POST"]);
  });

  it("no entry - nothing to allow", () => {
    const plan = planPath(TABLE, PAGES, "/nope");
    expect(plan.entry).toBeUndefined();
    expect(plan.allow).toEqual([]);
  });

  it("a page adds GET and HEAD to the Allow list, sorted", () => {
    expect(planPath(TABLE, PAGES, "/both").allow).toEqual(["DELETE", "GET", "HEAD"]);
  });

  it("tolerates a trailing slash as matchPath does", () => {
    expect(planPath(TABLE, PAGES, "/json/").entry?.path).toBe("/json");
  });
});

describe("decideApi() - which part of the app answers a method", () => {
  it("a handler answers its method", () => {
    expect(decideApi(planPath(TABLE, PAGES, "/json"), "GET", html)).toEqual({
      kind: "handler",
      file: "routes/json.ts",
    });
  });

  it("GET for HTML goes to the page when the path has one", () => {
    const plan = planPath(TABLE, PAGES, "/both");
    expect(decideApi(plan, "GET", html)).toEqual({ kind: "none" });
    expect(decideApi(plan, "GET", api)).toEqual({ kind: "handler", file: "routes/both.ts" });
  });

  it("reads the request type only when a GET is ambiguous", () => {
    let reads = 0;
    const count = (): "html" => {
      reads++;
      return "html";
    };
    decideApi(planPath(TABLE, PAGES, "/json"), "GET", count);
    decideApi(planPath(TABLE, PAGES, "/echo"), "POST", count);
    expect(reads).toBe(0);
  });

  it("an unanswered method is refused with the Allow list, OPTIONS answered", () => {
    const plan = planPath(TABLE, PAGES, "/echo");
    expect(decideApi(plan, "PUT", html)).toEqual({ kind: "not-allowed", allow: ["POST"] });
    expect(decideApi(plan, "OPTIONS", html)).toEqual({ kind: "options", allow: ["POST"] });
  });

  it("GET and HEAD with no handler fall through to the page", () => {
    const plan = planPath(TABLE, PAGES, "/page");
    expect(decideApi(plan, "GET", html)).toEqual({ kind: "none" });
    expect(decideApi(plan, "HEAD", html)).toEqual({ kind: "none" });
  });

  it("HEAD on a handler-only path runs the GET handler", () => {
    expect(decideApi(planPath(TABLE, PAGES, "/json"), "HEAD", html)).toEqual({
      kind: "handler",
      file: "routes/json.ts",
      exportName: "GET",
    });
  });

  it("HEAD on a handler-only path with no GET is refused with the Allow list", () => {
    expect(decideApi(planPath(TABLE, PAGES, "/echo"), "HEAD", html)).toEqual({
      kind: "not-allowed",
      allow: ["POST"],
    });
  });

  it("HEAD with a page at the path still goes to the page", () => {
    expect(decideApi(planPath(TABLE, PAGES, "/both"), "HEAD", api)).toEqual({ kind: "none" });
  });

  it("a socket-only path falls through for every method", () => {
    expect(decideApi(planPath(TABLE, PAGES, "/live"), "POST", html)).toEqual({ kind: "none" });
  });
});

// ---------------------------------------------------------------------------
// Bun.serve routes keys
// ---------------------------------------------------------------------------

describe("bunRoutePattern() - table paths in Bun's router syntax", () => {
  it("static paths are kept", () => {
    expect(bunRoutePattern("/")).toBe("/");
    expect(bunRoutePattern("/json")).toBe("/json");
    expect(isStaticPattern("/a/b")).toBe(true);
  });

  it("params are renamed by position, catch-alls become a trailing wildcard", () => {
    expect(bunRoutePattern("/users/:id")).toBe("/users/:p1");
    expect(bunRoutePattern("/docs/*rest")).toBe("/docs/*");
    expect(isStaticPattern("/users/:id")).toBe(false);
    expect(isStaticPattern("/docs/*")).toBe(false);
  });

  it("a segment Bun would read as syntax is not routed", () => {
    expect(bunRoutePattern("/a b")).toBeNull();
    expect(bunRoutePattern("/100%")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Startup file listing and response helpers
// ---------------------------------------------------------------------------

const DIR = join(process.cwd(), "temp-dispatch-plan");

describe("listFiles() - the built files, listed once", () => {
  beforeAll(() => {
    rmSync(DIR, { recursive: true, force: true });
    mkdirSync(join(DIR, "pages", "deep"), { recursive: true });
    writeFileSync(join(DIR, "a.js"), "");
    writeFileSync(join(DIR, "pages", "deep", "b.css"), "");
    symlinkSync(join(DIR, "a.js"), join(DIR, "link.js"));
    symlinkSync(join(DIR, "missing.js"), join(DIR, "dangling.js"));
  });
  afterAll(() => rmSync(DIR, { recursive: true, force: true }));

  it("lists files at every depth, not directories, following symlinks", () => {
    const files = listFiles(DIR);
    expect(files.has(join(DIR, "a.js"))).toBe(true);
    expect(files.has(join(DIR, "pages", "deep", "b.css"))).toBe(true);
    expect(files.has(join(DIR, "link.js"))).toBe(true);
    expect(files.has(join(DIR, "dangling.js"))).toBe(false);
    expect(files.has(join(DIR, "pages"))).toBe(false);
  });

  it("a missing directory lists nothing", () => {
    expect(listFiles(join(DIR, "nope")).size).toBe(0);
  });
});

describe("apiResponse() - a handler's result as a response", () => {
  it("passes a Response through", () => {
    const res = new Response("x");
    expect(apiResponse(res)).toBe(res);
  });

  it("serialises anything else as JSON with the same header as before", async () => {
    const res = apiResponse({ a: 1 });
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.text()).toBe('{"a":1}');
  });

  it("a header set on one response does not reach the next", () => {
    const first = apiResponse({ a: 1 });
    first.headers.set("Set-Cookie", "a=1");
    first.headers.set("Content-Type", "text/plain");
    const next = apiResponse({ a: 2 });
    expect([...next.headers]).toEqual([["content-type", "application/json"]]);
  });

  it("thenables are recognised, plain values are not", () => {
    expect(isThenable(Promise.resolve(1))).toBe(true);
    expect(isThenable({ then: () => undefined })).toBe(true);
    expect(isThenable({ a: 1 })).toBe(false);
    expect(isThenable(null)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PRD-153: planPath splits the pathname once and keeps each entry's Allow list
// ---------------------------------------------------------------------------

describe("planPath(): the same plan as matching each entry on its own", () => {
  // planPath as it was before PRD-153: matchPath per entry, per page, and a fresh Allow list.
  function reference(
    table: readonly RouteEntry[],
    pages: readonly { path: string }[],
    pathname: string,
  ): ReturnType<typeof planPath> {
    const found = table.find((e) => matchPath(e.path, pathname) !== null);
    if (found === undefined) return { entry: found, params: {}, hasPage: false, allow: [] };
    const params = matchPath(found.path, pathname) ?? {};
    const hasPage = found.hasPage || pages.some((r) => matchPath(r.path, pathname) !== null);
    const methods = Object.keys(found.methods);
    const answersGet = hasPage || methods.includes("GET");
    const allow = [...new Set([...methods, ...(answersGet ? ["GET", "HEAD"] : [])])].sort();
    return { entry: found, params, hasPage, allow };
  }

  const table: RouteEntry[] = [
    ...TABLE,
    entry("/docs/:section/:page", { methods: { GET: "routes/docs.ts", PUT: "routes/docs.ts" } }),
    entry("/files/*rest", { methods: { GET: "routes/files.ts" } }),
    entry("/shared/:id", { methods: { POST: "routes/shared.ts" } }),
  ];
  const pages = [...PAGES, { path: "/shared/:slug" }];
  const paths = [
    "/",
    "/json",
    "/json/",
    "//json",
    "/users/42",
    "/users/a%20b",
    "/users/%E0%A4%A",
    "/users/42/x",
    "/docs/a/b",
    "/docs/a",
    "/files",
    "/files/a/b%2Fc",
    "/files/a/%ZZ",
    "/shared/7",
    "/both",
    "/page",
    "/nowhere",
  ];

  it("matches the per-entry reference on every path", () => {
    for (const pathname of paths) {
      expect(planPath(table, pages, pathname)).toEqual(reference(table, pages, pathname));
    }
  });

  it("a page at a handler's pattern adds GET and HEAD to its Allow list", () => {
    expect(planPath(table, pages, "/shared/7").allow).toEqual(["GET", "HEAD", "POST"]);
    expect(planPath(table, [], "/shared/7").allow).toEqual(["POST"]);
  });
});

// ---------------------------------------------------------------------------
// PRD-153 round 2: whether two route patterns can match one pathname
// ---------------------------------------------------------------------------

describe("patternsOverlap(): whether one pathname could match both patterns", () => {
  it("disjoint statics, lengths or literal segments do not overlap", () => {
    expect(patternsOverlap("/users/:id", "/json")).toBe(false);
    expect(patternsOverlap("/users/:id", "/users/:id/posts/:post")).toBe(false);
    expect(patternsOverlap("/users/:id", "/items/:id")).toBe(false);
    expect(patternsOverlap("/users/:id/a", "/users/:id/b")).toBe(false);
  });

  it("a param meets any segment, a catch-all any rest of at least one", () => {
    expect(patternsOverlap("/users/:id", "/users/me")).toBe(true);
    expect(patternsOverlap("/users/:id", "/users/:slug")).toBe(true);
    expect(patternsOverlap("/:a/:b", "/users/:id")).toBe(true);
    expect(patternsOverlap("/users/:id", "/users/*rest")).toBe(true);
    expect(patternsOverlap("/users/:id", "/*")).toBe(true);
    expect(patternsOverlap("/users/:id/x", "/users/*rest")).toBe(true);
    // A catch-all needs a segment, so it never matches its own parent.
    expect(patternsOverlap("/users", "/users/*rest")).toBe(false);
    expect(patternsOverlap("/docs/*a", "/users/*b")).toBe(false);
  });

  it("never says no where some pathname matches both", () => {
    const patterns = [
      "/",
      "/json",
      "/users/:id",
      "/users/me",
      "/users/:id/posts/:post",
      "/users/*rest",
      "/:a/:b",
      "/*all",
      "/docs/:section/:page",
      "/docs/*rest",
    ];
    const paths = [
      "/",
      "/json",
      "/users",
      "/users/me",
      "/users/7",
      "/users/7/posts/1",
      "/users/7/x",
      "/a/b",
      "/docs/a/b",
      "/docs/a",
      "/docs/a/b/c",
    ];
    for (const left of patterns) {
      for (const right of patterns) {
        const both = paths.some(
          (path) => matchPath(left, path) !== null && matchPath(right, path) !== null,
        );
        if (both)
          expect(`${left} ${right} ${patternsOverlap(left, right)}`).toBe(`${left} ${right} true`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// PRD-153 task 4: a pattern route's pathname without a URL parse
// ---------------------------------------------------------------------------

describe("plainPathname(): the URL parser's pathname, or null when it could differ", () => {
  const SAME = [
    "http://localhost/users/7",
    "http://localhost:3000/users/a%20b",
    "http://127.0.0.1:42100/users/7?x=1&y=2",
    "http://localhost/users/a;b=c",
    "http://localhost/users/a@b:c",
    "http://localhost/users/7/",
    "http://localhost/users/%E0%A4%A",
    "http://localhost/users/a.b",
    "http://localhost/users/a..b",
    "http://10.0.0.1:80/q/7?a=1#x",
    "http://Example.COM:65535/users/7",
    "https://example.com/",
    "http://localhost/shop/x/y",
    "http://localhost/users//7",
  ];
  for (const url of SAME) {
    it(`agrees with new URL(): ${url}`, () => {
      expect(plainPathname(url)).toBe(new URL(url).pathname);
    });
  }

  // Each of these the parser rewrites (dot segments, encodes, a backslash) or reads past.
  const REFUSED = [
    "http://localhost/users/./7",
    "http://localhost/users/7/.",
    "http://localhost/users/x/..",
    "http://localhost/users/%2e/7",
    "http://localhost/users/%2E%2e",
    'http://localhost/users/a"b',
    "http://localhost/users/a{b}",
    "http://localhost/users/a`b",
    "http://localhost/users/a\\b",
    "http://localhost/users/a|b",
    "http://localhost/users/a^b",
    "http://localhost/users/caf\u00e9",
    "http://localhost/users/a b",
    "http://localhost/users/a\tb",
    "http://localhost/users/a<b>",
    "http://localhost/users/a#b",
    "http://a?b/users/7",
    "http://a#b/users/7",
    "http://a\\b/users/7",
    "http://user@host/users/7",
    "http://[::1]:8080/users/7",
    "http://1.2.3.999/users/7",
    "http://0x7f.1/users/7",
    "http://a..b/users/7",
    "http://xn--zz/users/7",
    "http://localhost:99999/users/7",
    "ws://localhost/users/7",
    "http://localhost",
    "localhost/users/7",
  ];
  for (const url of REFUSED) {
    it(`refuses: ${JSON.stringify(url)}`, () => {
      expect(plainPathname(url)).toBeNull();
    });
  }

  it("never disagrees with new URL() over generated paths", () => {
    const pieces = ["a", "7", ".", "..", "%2e", "%41", "%", ";", "@", ":", "!", "~", "-", "_", "*"];
    let checked = 0;
    for (const one of pieces) {
      for (const two of pieces) {
        for (const tail of ["", "/", "?q=1"]) {
          const url = `http://localhost:9/users/${one}${two}/${two}${tail}`;
          const plain = plainPathname(url);
          if (plain === null) continue;
          expect(plain).toBe(new URL(url).pathname);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });
});

describe("paramsFromBun(): Bun's own match, where Fast's matcher would give the same params", () => {
  const users = bunMatchFor("/users/:id");
  const nested = bunMatchFor("/a/:x/b/:y");

  it("names each param by the key bunRoutePattern gives Bun; a catch-all has none", () => {
    expect(bunRoutePattern("/a/:x/b/:y")).toBe("/a/:p1/b/:p3");
    expect(nested?.names).toEqual([
      ["x", "p1"],
      ["y", "p3"],
    ]);
    expect(bunMatchFor("/docs/*rest")).toBeNull();
    expect(bunMatchFor("/docs/:id/*")).toBeNull();
  });

  it("has none for a static segment the URL parser would encode or resolve", () => {
    for (const pattern of ["/a^b/:id", "/{c}/:id", '/a"b/:id', "/a<b>/:id", "/a|b/:id"]) {
      expect([pattern, bunMatchFor(pattern)]).toEqual([pattern, null]);
    }
    for (const pattern of ["/a`b/:id", "/./:id", "/../:id", "/é/:id", "/a\\b/:id"]) {
      expect([pattern, bunMatchFor(pattern)]).toEqual([pattern, null]);
    }
    // "*" and ":" never reach here: bunRoutePattern leaves them out as Bun's route syntax.
    expect(bunMatchFor("/a-b_c.d~e!$&'()+,;=@/:id")).not.toBeNull();
  });

  it("reads unreserved values under a plain Host, fresh per call, with the pathname", () => {
    if (users === null || nested === null) throw new Error("no match");
    const first = paramsFromBun(users, { p1: "42" }, "localhost:3000");
    expect(first).toEqual({ params: { id: "42" }, pathname: "/users/42" });
    expect(paramsFromBun(users, { p1: "42" }, "localhost:3000")?.params).not.toBe(first?.params);
    expect(paramsFromBun(nested, { p1: "A-z_0.9~", p3: "2" }, "127.0.0.1")).toEqual({
      params: { x: "A-z_0.9~", y: "2" },
      pathname: "/a/A-z_0.9~/b/2",
    });
  });

  it("refuses any value the URL parser or Fast's decoding could read otherwise", () => {
    if (users === null) throw new Error("no match");
    const values = ["", ".", "..", "a/b", "%", "%41", "a b", "a#b", "a+b", "a\\b", "é", "a?b"];
    for (const value of values) {
      expect([value, paramsFromBun(users, { p1: value }, "localhost")]).toEqual([value, null]);
    }
    expect(paramsFromBun(users, undefined, "localhost")).toBeNull();
    expect(paramsFromBun(users, {}, "localhost")).toBeNull();
  });

  it("refuses a Host the URL parser could refuse or rewrite", () => {
    if (users === null) throw new Error("no match");
    const hosts = [
      null,
      "",
      "ex ample",
      "localhost, a",
      "a/b",
      "user@a",
      "a:99999",
      "[::1]",
      "999.1.1.1",
      "xn--a",
    ];
    for (const host of hosts) {
      expect([host, paramsFromBun(users, { p1: "7" }, host)]).toEqual([host, null]);
    }
    // The last Host's verdict is kept: alternating Hosts still get their own.
    expect(paramsFromBun(users, { p1: "7" }, "localhost")).not.toBeNull();
    expect(paramsFromBun(users, { p1: "7" }, "ex ample")).toBeNull();
    expect(paramsFromBun(users, { p1: "7" }, "localhost")).not.toBeNull();
  });

  it("never disagrees with the URL parser and matchPath over generated values", () => {
    const pieces = ["a", "Z", "7", ".", "-", "_", "~", "%", "/", "#", "?", " ", "+", "é", "\\"];
    const pattern = "/users/:id/posts/:post";
    const match = bunMatchFor(pattern);
    if (match === null) throw new Error("no match");
    let accepted = 0;
    for (const a of pieces) {
      for (const b of pieces) {
        for (const c of ["", ".", "x"]) {
          const value = a + b + c;
          const read = paramsFromBun(match, { p1: value, p3: `${c}q` }, "localhost");
          if (read === null) continue;
          accepted++;
          const { pathname } = new URL(`http://localhost${read.pathname}`);
          expect(matchPath(pattern, pathname)).toEqual(read.params);
        }
      }
    }
    expect(accepted).toBeGreaterThan(100);
  });
});
