// A string-keyed cache that holds at most `maxEntries` values and evicts the
// least recently used. Recency is the Map's insertion order: a read re-inserts.

export interface LruCache<V> {
  get(key: string): V | undefined;
  has(key: string): boolean;
  set(key: string, value: V): void;
  delete(key: string): void;
  clear(): void;
  setMaxEntries(maxEntries: number): void;
  readonly size: number;
}

function assertBound(maxEntries: number): void {
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new Error(`A cache bound must be a positive integer, not ${String(maxEntries)}.`);
  }
}

export function createLruCache<V>(maxEntries: number): LruCache<V> {
  assertBound(maxEntries);
  const entries = new Map<string, V>();
  let bound = maxEntries;

  function evict(): void {
    while (entries.size > bound) {
      const oldest = entries.keys().next();
      if (oldest.done === true) return;
      entries.delete(oldest.value);
    }
  }

  return {
    get(key: string): V | undefined {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key) as V;
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    has(key: string): boolean {
      return entries.has(key);
    },
    set(key: string, value: V): void {
      entries.delete(key);
      entries.set(key, value);
      evict();
    },
    delete(key: string): void {
      entries.delete(key);
    },
    clear(): void {
      entries.clear();
    },
    setMaxEntries(next: number): void {
      assertBound(next);
      bound = next;
      evict();
    },
    get size(): number {
      return entries.size;
    },
  };
}
