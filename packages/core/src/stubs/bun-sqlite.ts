// Client-side stub for bun:sqlite.
// bun:sqlite is a server-only Bun API; this stub prevents the browser from
// choking when server-only code that imports it is included in a shared module.

export class Database {
  constructor(_filename?: string, _options?: unknown) {}
  query(_sql: string) {
    return {
      all: () => [],
      get: () => undefined,
      run: () => ({ changes: 0, lastInsertRowid: 0 }),
    };
  }
  exec(_sql: string): void {}
  close(): void {}
  // oxlint-disable-next-line typescript/no-explicit-any -- stub must accept any args
  prepare(_sql: string): any {
    return {
      all: () => [],
      get: () => undefined,
      run: () => ({ changes: 0, lastInsertRowid: 0 }),
      finalize: () => {},
    };
  }
}

export default { Database };
