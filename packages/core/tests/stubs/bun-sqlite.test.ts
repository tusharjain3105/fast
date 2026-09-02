import { Database as RealDatabase } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { Database as StubDatabase } from "../../src/stubs/bun-sqlite";

/**
 * The browser stub for bun:sqlite.
 *
 * Server-only modules get pulled into the client bundle all the time: a page
 * imports a loader, the loader imports the database. The stub is what keeps
 * that from throwing in the browser, so its surface has to cover what code
 * actually calls, and its return shapes have to match the real driver. A stub
 * that returns `undefined` where bun:sqlite returns `null` moves the bug rather
 * than preventing it: the code works in the browser and breaks on the server,
 * or the reverse.
 */

describe("bun:sqlite stub", () => {
  it("constructs without a filename", () => {
    expect(() => new StubDatabase()).not.toThrow();
    expect(() => new StubDatabase(":memory:")).not.toThrow();
  });

  it("has every method the real Database exposes that app code calls", () => {
    // `db.run(...)` for a PRAGMA at module scope is the exact call that used to
    // throw "db._db.run is not a function" in the browser.
    const stub = new StubDatabase();
    for (const method of ["query", "run", "exec", "prepare", "transaction", "close"]) {
      expect(typeof (stub as unknown as Record<string, unknown>)[method]).toBe("function");
    }
  });

  it("runs a statement and reports no changes", () => {
    const result = new StubDatabase().run("PRAGMA foreign_keys = ON");
    expect(result.changes).toBe(0);
  });

  it("returns null from get(), matching bun:sqlite", () => {
    // bun:sqlite yields null for no row, not undefined. Code written against
    // the stub's undefined breaks on the server, and the reverse.
    const real = new RealDatabase(":memory:");
    real.run("CREATE TABLE t (id INTEGER)");
    expect(real.query("SELECT * FROM t WHERE id = ?").get(1)).toBeNull();
    expect(new StubDatabase().query("SELECT 1").get()).toBeNull();
    real.close();
  });

  it("returns an empty array from all()", () => {
    expect(new StubDatabase().query("SELECT 1").all()).toEqual([]);
  });

  it("accepts bindings on every statement method", () => {
    const statement = new StubDatabase().query("SELECT ?");
    expect(() => statement.all(1, "two")).not.toThrow();
    expect(() => statement.get(1)).not.toThrow();
    expect(() => statement.run(1)).not.toThrow();
  });

  it("returns a callable from transaction(), matching bun:sqlite", () => {
    // db.transaction(fn)() is the documented shape, and a stub that returns
    // undefined turns it into "x is not a function" in the browser.
    const stub = new StubDatabase();
    const wrapped = stub.transaction(() => 42);
    expect(typeof wrapped).toBe("function");
    expect(wrapped()).toBe(42);
  });

  it("passes arguments through a transaction", () => {
    const stub = new StubDatabase();
    expect(stub.transaction((n: number) => n * 2)(21)).toBe(42);
  });

  it("exposes the properties app code reads", () => {
    const stub = new StubDatabase();
    expect(typeof stub.filename).toBe("string");
    expect(() => stub.close()).not.toThrow();
  });

  it("is a no-op for close and exec", () => {
    const stub = new StubDatabase();
    expect(() => stub.exec("DROP TABLE t")).not.toThrow();
    expect(() => stub.close()).not.toThrow();
  });
});
