// PRD-48 criterion 1 — a pathname resolves to the chain above it, parent first.
//
// The chain is selected from the path and not from a matched route, so a
// pathname no route claims still resolves. That is what lets a middleware
// cover a 404 under a protected prefix.

import { describe, expect, it } from "bun:test";

import { coveredPrefixes, resolveChain } from "../../src/middleware/resolve";
import type { Middleware, MiddlewareEntry } from "../../src/middleware/types";

const noop: Middleware = (_ctx, next) => next();

function entry(prefix: string): MiddlewareEntry {
  return { prefix, filePath: `routes${prefix}/_middleware.ts`, middleware: noop };
}

describe("resolveChain(): depth composition", () => {
  const entries = [entry(""), entry("/admin")];

  it("returns root then admin for a path beneath both", () => {
    expect(resolveChain(entries, "/admin/users").map((e) => e.prefix)).toEqual(["", "/admin"]);
  });

  it("returns the root alone for a path outside admin", () => {
    expect(resolveChain(entries, "/about").map((e) => e.prefix)).toEqual([""]);
  });

  it("includes a prefix that equals the pathname exactly", () => {
    expect(resolveChain(entries, "/admin").map((e) => e.prefix)).toEqual(["", "/admin"]);
  });

  it("orders parent before child regardless of input order", () => {
    const reversed = [entry("/admin/users"), entry("/admin"), entry("")];
    expect(resolveChain(reversed, "/admin/users/7").map((e) => e.prefix)).toEqual([
      "",
      "/admin",
      "/admin/users",
    ]);
  });

  it("returns an empty chain when nothing covers the path", () => {
    expect(resolveChain([entry("/admin")], "/about")).toEqual([]);
  });
});

describe("resolveChain(): dynamic segments", () => {
  // ":id" comes from convertSegment("[id]"), so the matching rule here is the
  // router's own. A second rule would drift from it.
  const entries = [entry("/users/:id")];

  it("covers a concrete segment in the param position", () => {
    expect(resolveChain(entries, "/users/7").map((e) => e.prefix)).toEqual(["/users/:id"]);
  });

  it("covers everything beneath the param segment", () => {
    expect(resolveChain(entries, "/users/7/edit").map((e) => e.prefix)).toEqual(["/users/:id"]);
  });

  it("does not cover the parent of the param segment", () => {
    expect(resolveChain(entries, "/users")).toEqual([]);
  });

  it("matches a catch-all against the remainder of the path", () => {
    expect(resolveChain([entry("/docs/*")], "/docs/a/b/c").map((e) => e.prefix)).toEqual([
      "/docs/*",
    ]);
  });

  it("does not cover the parent of a catch-all, matching the :param rule", () => {
    expect(resolveChain([entry("/docs/*")], "/docs")).toEqual([]);
  });

  it("covers a single segment beneath a catch-all", () => {
    expect(resolveChain([entry("/docs/*")], "/docs/intro").map((e) => e.prefix)).toEqual([
      "/docs/*",
    ]);
  });
});

describe("coveredPrefixes(): what the client is told", () => {
  it("lists every prefix once, shortest first", () => {
    expect(coveredPrefixes([entry("/admin/users"), entry(""), entry("/admin")])).toEqual([
      "",
      "/admin",
      "/admin/users",
    ]);
  });

  // PRD-77 FR1: the list rides in every page's state script, so its bytes must
  // not depend on the order the directory scan found the files in.
  it("lists prefixes of one depth in one order, whatever order the scan found them", () => {
    const forward = coveredPrefixes([entry("/a"), entry("/b"), entry("/a/x"), entry("/b/y")]);
    const backward = coveredPrefixes([entry("/b/y"), entry("/a/x"), entry("/b"), entry("/a")]);
    expect(backward).toEqual(forward);
    expect(forward).toEqual(["/a", "/b", "/a/x", "/b/y"]);
  });
});
