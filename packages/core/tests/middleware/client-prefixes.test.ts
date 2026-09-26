// PRD-48 criterion 5: the client is told which paths must reach the server.
//
// Server middleware cannot see a default client navigation, because nav-fetch
// is opt-in per route. Rather than a second policy on the client, the server
// ships the prefixes it covers and the client obeys them. One source of truth,
// so there is nothing to drift.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { _setMiddlewarePrefixes, MIDDLEWARE_PREFIXES_KEY } from "../../src/middleware/prefixes";
import { coveredPrefixes, isCoveredPath } from "../../src/middleware/resolve";
import { scanMiddleware } from "../../src/middleware/scan";
import { renderToString } from "../../src/ssr/render";

describe("isCoveredPath() - what the client forces to the server", () => {
  it("covers everything when the root has middleware", () => {
    expect(isCoveredPath(["", "/admin"], "/about")).toBe(true);
  });

  it("covers a path beneath a prefix", () => {
    expect(isCoveredPath(["/admin"], "/admin/users")).toBe(true);
  });

  it("does not cover a path outside every prefix", () => {
    expect(isCoveredPath(["/admin"], "/about")).toBe(false);
  });

  it("matches a dynamic segment the same way the server does", () => {
    expect(isCoveredPath(["/users/:id"], "/users/7/edit")).toBe(true);
    expect(isCoveredPath(["/users/:id"], "/users")).toBe(false);
  });

  it("covers nothing when no prefix was shipped", () => {
    expect(isCoveredPath([], "/admin")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The bootstrap payload
// ---------------------------------------------------------------------------

function stateOf(html: string): Record<string, unknown> {
  const match = html.match(/<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/);
  return JSON.parse(match?.[1] ?? "{}") as Record<string, unknown>;
}

describe("renderToString() - the prefixes ride in the bootstrap payload", () => {
  let root = "";

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "fast-mw-prefixes-"));
    await mkdir(join(root, "admin"), { recursive: true });
    await mkdir(join(root, "users", "[id]"), { recursive: true });
    const passThrough = `export default (ctx, next) => next();\n`;
    await writeFile(join(root, "admin", "_middleware.ts"), passThrough);
    await writeFile(join(root, "users", "[id]", "_middleware.ts"), passThrough);
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  afterEach(() => _setMiddlewarePrefixes([]));

  it("carries the prefixes the scan found, not a hand-written list", async () => {
    _setMiddlewarePrefixes(coveredPrefixes(await scanMiddleware(root)));
    const html = await renderToString(() => "page" as never);
    expect(stateOf(html)[MIDDLEWARE_PREFIXES_KEY]).toEqual(["/admin", "/users/:id"]);
  });

  it("leaves the payload untouched when nothing is covered", async () => {
    const html = await renderToString(() => "page" as never);
    expect(Object.hasOwn(stateOf(html), MIDDLEWARE_PREFIXES_KEY)).toBe(false);
  });
});
