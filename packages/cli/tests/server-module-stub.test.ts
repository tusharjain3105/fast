import { describe, expect, it } from "bun:test";

import { isServerModuleSpecifier, serverModuleExportNames } from "../src/server-modules";

/**
 * PRD-38: `*.server.ts` resolution differs by build target.
 *
 * On the server the real module loads. In the client build it is replaced with
 * stand-ins carrying the same export names, so the importing module still links
 * and every export throws on first use.
 *
 * The matching has to be tight. Too loose and a legitimate file called
 * `observer.ts` or `myserver.ts` gets stubbed, which fails in the browser for a
 * reason nobody will guess.
 */

describe("isServerModuleSpecifier", () => {
  it("matches the four route-file extensions", () => {
    for (const path of [
      "/app/lib/db.server.ts",
      "/app/lib/db.server.tsx",
      "/app/lib/db.server.js",
      "/app/lib/db.server.jsx",
    ]) {
      expect(isServerModuleSpecifier(path)).toBe(true);
    }
  });

  it("matches an extensionless specifier, which is how imports are written", () => {
    // `import { db } from "../lib/db.server"` has no extension at the call site.
    expect(isServerModuleSpecifier("../lib/db.server")).toBe(true);
    expect(isServerModuleSpecifier("./auth.server")).toBe(true);
  });

  it("does not match a file that merely contains the word server", () => {
    for (const path of [
      "/app/lib/observer.ts",
      "/app/lib/myserver.ts",
      "/app/lib/server.ts",
      "/app/lib/server/index.ts",
      "/app/lib/dbserver.ts",
    ]) {
      expect(isServerModuleSpecifier(path)).toBe(false);
    }
  });

  it("does not match a directory named server", () => {
    expect(isServerModuleSpecifier("../server/db.ts")).toBe(false);
  });

  it("requires the marker to be the final segment before the extension", () => {
    expect(isServerModuleSpecifier("/app/lib/db.server.helper.ts")).toBe(false);
  });

  it("matches a package-relative specifier", () => {
    expect(isServerModuleSpecifier("@app/lib/session.server")).toBe(true);
  });
});

describe("serverModuleExportNames", () => {
  it("lists the names a module exports", () => {
    const names = serverModuleExportNames(
      `export const db = 1;
export function migrate() {}
export default class Store {}`,
    );
    expect(names.sort()).toEqual(["db", "default", "migrate"]);
  });

  it("includes renamed exports under their external name", () => {
    const names = serverModuleExportNames(`const a = 1;\nexport { a as db };`);
    expect(names).toContain("db");
    expect(names).not.toContain("a");
  });

  it("returns an empty list for a module with no exports", () => {
    expect(serverModuleExportNames(`console.log("side effect");`)).toEqual([]);
  });

  it("does not throw on a module it cannot parse", () => {
    // A broken server module should fail the server build with its own error,
    // not crash the client build with a parse error from the stub generator.
    expect(() => serverModuleExportNames(`export const = ;`)).not.toThrow();
  });
});
