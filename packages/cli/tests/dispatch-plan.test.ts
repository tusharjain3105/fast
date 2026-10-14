import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  apiResponse,
  bunRoutePattern,
  decideApi,
  isStaticPattern,
  isThenable,
  listFiles,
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
