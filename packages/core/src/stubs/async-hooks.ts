// Client-side stub for node:async_hooks.
// AsyncLocalStorage is a server-only concept; in the browser it's a no-op.

export class AsyncLocalStorage<T> {
  private _store: T | undefined;

  run<R>(store: T, fn: () => R): R {
    this._store = store;
    try {
      return fn();
    } finally {
      this._store = undefined;
    }
  }

  getStore(): T | undefined {
    return this._store;
  }
}

export default { AsyncLocalStorage };
