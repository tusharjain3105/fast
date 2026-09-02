// Client-side stub for bun:sqlite.
//
// bun:sqlite is a server-only Bun API, and server-only modules reach the client
// bundle routinely: a page imports a loader, the loader imports the database.
// This stub is what keeps that from throwing in the browser.
//
// Two rules it has to follow. It needs every method app code actually calls,
// including the ones invoked at module scope (`db.run("PRAGMA ...")`) and the
// ones that return callables (`db.transaction(fn)()`). And its return shapes
// have to match the real driver: bun:sqlite yields `null` for a missing row,
// not `undefined`, so a stub returning `undefined` just moves the bug to the
// other environment.

interface StubStatement {
  all(...bindings: unknown[]): unknown[];
  get(...bindings: unknown[]): null;
  values(...bindings: unknown[]): unknown[][];
  run(...bindings: unknown[]): { changes: number; lastInsertRowid: number };
  iterate(...bindings: unknown[]): IterableIterator<unknown>;
  finalize(): void;
  toString(): string;
}

function statement(sql: string): StubStatement {
  return {
    all: () => [],
    // null, not undefined: this is what bun:sqlite returns for no row.
    get: () => null,
    values: () => [],
    run: () => ({ changes: 0, lastInsertRowid: 0 }),
    iterate: () => [][Symbol.iterator](),
    finalize: () => {},
    toString: () => sql,
  };
}

export class Database {
  readonly filename: string;

  constructor(filename?: string, _options?: unknown) {
    this.filename = filename ?? ":memory:";
  }

  query(sql: string): StubStatement {
    return statement(sql);
  }

  prepare(sql: string): StubStatement {
    return statement(sql);
  }

  run(_sql: string, ..._bindings: unknown[]): { changes: number; lastInsertRowid: number } {
    return { changes: 0, lastInsertRowid: 0 };
  }

  exec(_sql: string, ..._bindings: unknown[]): void {}

  /**
   * Mirrors bun:sqlite: transaction(fn) returns a wrapped fn you then call.
   * Returning the result directly would make `db.transaction(fn)()` throw.
   */
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return (...args: A) => fn(...args);
  }

  loadExtension(_name: string): void {}
  serialize(): Uint8Array {
    return new Uint8Array();
  }
  close(): void {}
  [Symbol.dispose](): void {}
}

export default { Database };
