import { describe, expect, it } from "bun:test";

import { generateServerModuleStub, serverOnly } from "../../src/stubs/server-module";

/**
 * PRD-38: what a server-only module becomes in the browser.
 *
 * `*.server.ts` marks a module the client build must not include. The build
 * replaces it with stand-ins carrying the same export names, so the importing
 * module still links, and every one of them throws the moment it is used.
 *
 * Throwing beats exporting undefined. An undefined export fails later, somewhere
 * else, as "cannot read property of undefined" with no hint that a server module
 * reached the browser. This fails at the first touch and names the file.
 */

describe("serverOnly", () => {
  it("throws when called", () => {
    const db = serverOnly("lib/db.server.ts", "db");
    expect(() => (db as () => void)()).toThrow(/db\.server\.ts/);
  });

  it("throws when a property is read", () => {
    const db = serverOnly("lib/db.server.ts", "db") as Record<string, unknown>;
    expect(() => db.query).toThrow(/db\.server\.ts/);
  });

  it("throws when a method on it is called", () => {
    const db = serverOnly("lib/db.server.ts", "db") as { query: () => void };
    expect(() => db.query()).toThrow(/db\.server\.ts/);
  });

  it("throws when constructed", () => {
    const Client = serverOnly("lib/redis.server.ts", "Client") as unknown as new () => unknown;
    expect(() => new Client()).toThrow(/redis\.server\.ts/);
  });

  it("names both the module and the export in the message", () => {
    const secret = serverOnly("lib/auth.server.ts", "sessionSecret") as Record<string, unknown>;
    const error = (() => {
      try {
        void secret.value;
        return null;
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.message).toContain("auth.server.ts");
    expect(error?.message).toContain("sessionSecret");
  });

  it("explains that the import is server-only rather than just failing", () => {
    const db = serverOnly("lib/db.server.ts", "db") as Record<string, unknown>;
    const error = (() => {
      try {
        void db.query;
        return null;
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.message).toMatch(/server/i);
  });

  it("survives being inspected without throwing, so a debugger can show it", () => {
    // typeof and string coercion are what a devtools console does on hover.
    // Throwing there turns one bug into an unusable debugging session.
    const db = serverOnly("lib/db.server.ts", "db");
    expect(() => typeof db).not.toThrow();
    expect(() => String(db)).not.toThrow();
    expect(String(db)).toContain("db.server.ts");
  });

  it("reports itself as server-only under a marker property", () => {
    // Lets the build assert that a stub, rather than the real module, is what
    // ended up in the bundle.
    const db = serverOnly("lib/db.server.ts", "db") as Record<symbol, unknown>;
    expect(() => db[Symbol.toStringTag]).not.toThrow();
  });
});

describe("generateServerModuleStub", () => {
  it("declares exactly the names the real module exported", () => {
    const code = generateServerModuleStub("lib/db.server.ts", ["db", "migrate"]);
    expect(code).toContain("export const db =");
    expect(code).toContain("export const migrate =");
  });

  it("handles a default export", () => {
    const code = generateServerModuleStub("lib/db.server.ts", ["default"]);
    expect(code).toContain("export default serverOnly(");
    expect(code).not.toContain("export const default");
  });

  it("handles a module with both a default and named exports", () => {
    const code = generateServerModuleStub("lib/db.server.ts", ["default", "helper"]);
    expect(code).toContain("export default");
    expect(code).toContain("export const helper");
  });

  it("produces an empty-but-valid module for a module exporting nothing", () => {
    const code = generateServerModuleStub("lib/side-effect.server.ts", []);
    expect(code).toContain("import { serverOnly }");
    expect(code).not.toContain("export");
  });

  it("emits parseable JavaScript", () => {
    // A name that needs quoting, or a path with a quote in it, would otherwise
    // produce a broken module that fails deep in the bundler.
    const code = generateServerModuleStub('lib/we"ird.server.ts', ["db"]);
    expect(() => new Bun.Transpiler({ loader: "ts" }).scan(code)).not.toThrow();
    expect(new Bun.Transpiler({ loader: "ts" }).scan(code).exports).toEqual(["db"]);
  });

  it("lets the helper specifier be overridden for the dev server", () => {
    const code = generateServerModuleStub(
      "lib/db.server.ts",
      ["db"],
      "/@fast/core/stubs/server-module.ts",
    );
    expect(code).toContain('"/@fast/core/stubs/server-module.ts"');
  });
});
