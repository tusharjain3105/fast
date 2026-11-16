import { describe, expect, it } from "bun:test";

import type { Advisory, ShieldRule } from "../../src/advisories/feed";
import {
  activeShields,
  compileGlob,
  compileShields,
  decide,
  pathReadings,
  type ShieldRequest,
} from "../../src/advisories/shields";
import { feedOf } from "./test-keys";

function request(
  path: string,
  init: { method?: string; headers?: [string, string][] } = {},
): ShieldRequest {
  // As a server sees it: the path after the host, never resolved against a base.
  const url = new URL(`http://app.test${path}`);
  return {
    method: init.method ?? "GET",
    pathname: () => url.pathname,
    headers: new Headers(init.headers ?? []),
    queryHas: (key) => url.searchParams.has(key),
  };
}

function shields(...rules: ShieldRule[]): ReturnType<typeof compileShields> {
  return compileShields(
    rules.map((rule, index) => ({ advisoryId: "FAST-1", severity: "critical", index, rule })),
  );
}

function kind(rules: ReturnType<typeof compileShields>, req: ShieldRequest): string {
  return decide(rules, req).kind;
}

// ---------------------------------------------------------------------------
// Task 4: which shields apply
// ---------------------------------------------------------------------------

describe("activeShields(): severity and version scoping", () => {
  const rule: ShieldRule = { action: "reject", match: { path: "/admin" } };
  const advisory = (overrides: Partial<Advisory> = {}): Advisory => ({
    id: "FAST-1",
    severity: "critical",
    package: "@fast/core",
    affected: "<0.2.4",
    fixed: "0.2.4",
    shields: [rule],
    ...overrides,
  });
  const run = (
    advisories: Advisory[],
    options: { installed?: string; running?: string; severities?: string[] } = {},
  ): number =>
    activeShields(feedOf({ advisories }), {
      installed: { "@fast/core": options.installed ?? "0.2.3" },
      running: options.running === undefined ? undefined : { "@fast/core": options.running },
      severities: new Set((options.severities ?? ["critical"]) as Advisory["severity"][]),
    }).length;

  it("an enabled severity in the affected range: active, with no code: true needed", () => {
    expect(run([advisory()])).toBe(1);
  });

  it("not for a severity security.autoPatch leaves off, nor with none enabled", () => {
    expect(run([advisory({ severity: "high" })])).toBe(0);
    expect(run([advisory()], { severities: [] })).toBe(0);
  });

  it("retires once the installed or the running version has the fix", () => {
    expect(run([advisory()], { installed: "0.2.4" })).toBe(0);
    expect(run([advisory()], { running: "0.2.4" })).toBe(0);
    expect(run([advisory({ affected: ">=0.3.0 <0.3.2", fixed: "0.3.2" })])).toBe(0);
  });

  it("no feed: none", () => {
    expect(activeShields(null, { installed: {}, severities: new Set(["critical"]) })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 4: paths, as the router reads them and every way around it
// ---------------------------------------------------------------------------

describe("shield paths: bypass variants all match", () => {
  const admin = shields({ action: "reject", match: { path: "/admin" } });

  for (const path of [
    "/admin",
    "//admin",
    "/%61dmin",
    "/admin/.",
    "/./admin",
    "/admin;x",
    "/admin/",
    "/ADMIN",
    "/%2561dmin",
    "/x/../admin",
    "/%2e/admin",
    "/x/%2e%2e/admin",
    "/x%2f..%2fadmin",
  ]) {
    it(`${path} is /admin`, () => {
      expect(kind(admin, request(path))).toBe("reject");
    });
  }

  it("other paths pass", () => {
    for (const path of ["/", "/admins", "/x/admin", "/admin/users"]) {
      expect(kind(admin, request(path)), path).toBe("pass");
    }
  });

  it("navigation and data URLs read as the page they answer for", () => {
    for (const path of [
      "/__fast/nav/admin",
      "/__fast/data/admin",
      "/__fast/data/%61dmin",
      "/__fast/nav//admin/",
      "/__fast/%6eav/admin",
    ]) {
      expect(kind(admin, request(path)), path).toBe("reject");
    }
    expect(kind(admin, request("/__fast/nav/other"))).toBe("pass");
  });

  it("past 2048 characters or 128 segments after normalizing, no path shield matches", () => {
    const everything = shields({ action: "reject", match: { path: "/**" } });
    expect(kind(everything, request(`/${"a/".repeat(127)}b`))).toBe("reject");
    expect(kind(everything, request(`/${"a/".repeat(130)}b`))).toBe("pass");
    expect(kind(everything, request(`/${"a".repeat(2100)}`))).toBe("pass");
    // Padding with dot segments normalizes away: it cannot push /admin past the caps.
    expect(kind(admin, request(`/${"./".repeat(1500)}admin`))).toBe("reject");
  });

  it("readings: decoded up to three times, normalized each time", () => {
    expect(pathReadings("/a//b/./c/../d;v=1/")).toEqual(["/a/b/d"]);
    expect(pathReadings("/%252561")).toContain("/a");
  });
});

describe("compileGlob(): * one segment, ** many", () => {
  it("* matches within one segment", () => {
    const glob = compileGlob("/api/*/delete");
    expect(glob("/api/users/delete")).toBe(true);
    expect(glob("/api/a/b/delete")).toBe(false);
    expect(compileGlob("/files/*.php")("/files/shell.php")).toBe(true);
    expect(compileGlob("/files/*.php")("/files/a/shell.php")).toBe(false);
  });

  it("** matches any number of segments, none included", () => {
    const glob = compileGlob("/api/**");
    expect(glob("/api")).toBe(true);
    expect(glob("/api/a/b/c")).toBe(true);
    expect(compileGlob("/**/secret")("/a/b/secret")).toBe(true);
    expect(compileGlob("/**/secret")("/secret")).toBe(true);
  });

  it("a pattern built to backtrack stays fast", () => {
    const glob = compileGlob(`/${"**/".repeat(20)}x`);
    const started = performance.now();
    expect(glob(`/${"a/".repeat(60)}y`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(100);
  });
});

// ---------------------------------------------------------------------------
// Task 4: the other matchers and the actions
// ---------------------------------------------------------------------------

describe("shield matchers", () => {
  it("method", () => {
    const rule = shields({ action: "reject", match: { method: ["POST"], path: "/x" } });
    expect(kind(rule, request("/x", { method: "POST" }))).toBe("reject");
    expect(kind(rule, request("/x"))).toBe("pass");
  });

  it("header names without case, every duplicate value checked", () => {
    const prefix = shields({
      action: "reject",
      match: { header: { name: "X-Middleware-Subrequest", prefix: "middleware" } },
    });
    expect(
      kind(prefix, request("/", { headers: [["x-middleware-subrequest", "middleware:1"]] })),
    ).toBe("reject");
    const doubled = request("/", {
      headers: [
        ["x-middleware-subrequest", "harmless"],
        ["X-Middleware-Subrequest", "MIDDLEWARE:x"],
      ],
    });
    expect(kind(prefix, doubled)).toBe("reject");
    expect(kind(prefix, request("/", { headers: [["x-middleware-subrequest", "no"]] }))).toBe(
      "pass",
    );
    const equals = shields({ action: "reject", match: { header: { name: "x-a", equals: "B" } } });
    expect(kind(equals, request("/", { headers: [["X-A", "b"]] }))).toBe("reject");
    const present = shields({
      action: "reject",
      match: { header: { name: "x-a", present: true } },
    });
    expect(kind(present, request("/", { headers: [["x-a", ""]] }))).toBe("reject");
    const absent = shields({
      action: "reject",
      match: { header: { name: "x-a", present: false } },
    });
    expect(kind(absent, request("/"))).toBe("reject");
  });

  it("query key present, decoded", () => {
    const rule = shields({ action: "reject", match: { query: "debug" } });
    expect(kind(rule, request("/?debug=1"))).toBe("reject");
    expect(kind(rule, request("/?%64ebug"))).toBe("reject");
    expect(kind(rule, request("/?other=debug"))).toBe("pass");
  });

  it("content type by media type, or a family with /*", () => {
    const exact = shields({ action: "reject", match: { contentType: "text/x-component" } });
    expect(
      kind(exact, request("/", { headers: [["content-type", "Text/X-Component; charset=utf-8"]] })),
    ).toBe("reject");
    const family = shields({ action: "reject", match: { contentType: "multipart/*" } });
    expect(
      kind(
        family,
        request("/", { headers: [["content-type", "multipart/form-data; boundary=x"]] }),
      ),
    ).toBe("reject");
    expect(kind(family, request("/", { headers: [["content-type", "text/plain"]] }))).toBe("pass");
  });

  it("body size: a declared length decides at once; a streamed body is counted", () => {
    const rule = shields({ action: "reject", match: { bodyLargerThan: 10 } });
    const big = request("/", { method: "POST", headers: [["content-length", "11"]] });
    expect(kind(rule, big)).toBe("reject");
    const small = request("/", { method: "POST", headers: [["content-length", "10"]] });
    expect(kind(rule, small)).toBe("pass");
    const chunked = request("/", { method: "POST", headers: [["transfer-encoding", "chunked"]] });
    expect(decide(rule, chunked)).toMatchObject({ kind: "count-body", limit: 10 });
    expect(kind(rule, request("/", { method: "GET" }))).toBe("pass");
  });

  it("several body-size shields: the smallest limit is counted, attributed to its shield", () => {
    const rules = shields(
      { action: "reject", match: { bodyLargerThan: 100 } },
      { action: "reject", status: 403, match: { bodyLargerThan: 10 } },
    );
    const chunked = request("/", { method: "POST", headers: [["transfer-encoding", "chunked"]] });
    expect(decide(rules, chunked)).toMatchObject({
      kind: "count-body",
      limit: 10,
      shield: { label: "FAST-1#2" },
    });
  });

  it("a GET or HEAD with a body is counted too", () => {
    const rule = shields({ action: "reject", match: { bodyLargerThan: 10 } });
    expect(kind(rule, request("/", { headers: [["content-length", "11"]] }))).toBe("reject");
    expect(
      kind(rule, request("/", { method: "HEAD", headers: [["transfer-encoding", "chunked"]] })),
    ).toBe("count-body");
  });

  it("stripHeader removes the header from the request and passes it on", () => {
    const rule = shields({
      action: "stripHeader",
      header: "x-middleware-subrequest",
      match: { header: { name: "x-middleware-subrequest", present: true } },
    });
    const req = request("/", { headers: [["x-middleware-subrequest", "1"]] });
    const stripped: string[] = [];
    expect(decide(rule, req, (shield) => stripped.push(shield.label)).kind).toBe("pass");
    expect(req.headers.has("x-middleware-subrequest")).toBe(false);
    expect(stripped).toEqual(["FAST-1#1"]);
  });

  it("every matcher of a rule must match", () => {
    const rule = shields({
      action: "reject",
      match: { method: ["POST"], path: "/admin", query: "x" },
    });
    expect(kind(rule, request("/admin?x", { method: "POST" }))).toBe("reject");
    expect(kind(rule, request("/admin", { method: "POST" }))).toBe("pass");
  });
});
