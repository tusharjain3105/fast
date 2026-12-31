import { memoryQuota, type RateLimitPolicy, type RateLimitStore } from "../rate-limit";
import type { CacheAdapter, CacheSubscriber } from "./types";

interface Entry {
  value: string;
  /** Absolute expiry in ms, or null for "never". */
  expiresAt: number | null;
}

export interface MemoryAdapterOptions {
  /** Hard cap on entries; the least recently used is evicted past it. */
  maxEntries?: number;
  /** Injectable clock so TTL behaviour is testable without sleeping. */
  now?: () => number;
}

/**
 * In-process cache backend. This is the default so an app works with no Redis
 * running: a single Bun process gets real caching, and swapping in the Redis
 * adapter is the only change needed to share that cache across processes.
 *
 * Recency is tracked by Map insertion order rather than a separate LRU list.
 * JS Maps iterate in insertion order, so deleting and re-inserting a key moves
 * it to the end, and the first key in iteration order is always the coldest.
 */
export class MemoryAdapter implements CacheAdapter {
  readonly #entries = new Map<string, Entry>();
  readonly #channels = new Map<string, Set<CacheSubscriber>>();
  readonly #maxEntries: number;
  readonly #now: () => number;

  constructor(options: MemoryAdapterOptions = {}) {
    this.#maxEntries = options.maxEntries ?? 10_000;
    this.#now = options.now ?? Date.now;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** Reads through the expiry check, deleting on the way if the entry is stale. */
  #live(key: string): Entry | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= this.#now()) {
      this.#entries.delete(key);
      return undefined;
    }
    return entry;
  }

  #touch(key: string, entry: Entry): void {
    this.#entries.delete(key);
    this.#entries.set(key, entry);
  }

  #evict(): void {
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) return;
      this.#entries.delete(oldest.value);
    }
  }

  get(key: string): Promise<string | undefined> {
    const entry = this.#live(key);
    if (entry === undefined) return Promise.resolve(undefined);
    this.#touch(key, entry);
    return Promise.resolve(entry.value);
  }

  set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    // A caller computing a TTL from a deadline can land on zero or negative.
    // Storing that would mean "cache forever", the opposite of what was meant.
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return Promise.resolve();
    const expiresAt = ttlSeconds === undefined ? null : this.#now() + ttlSeconds * 1000;
    this.#entries.delete(key);
    this.#entries.set(key, { value, expiresAt });
    this.#evict();
    return Promise.resolve();
  }

  del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      // Count only entries that were actually live, so the return value matches
      // Redis DEL semantics rather than counting expired-but-unswept keys.
      if (this.#live(key) !== undefined) removed++;
      this.#entries.delete(key);
    }
    return Promise.resolve(removed);
  }

  mget(keys: string[]): Promise<(string | undefined)[]> {
    return Promise.all(keys.map((key) => this.get(key)));
  }

  /** Create once per policy and share the returned store across requests. */
  rateLimitStore(policy: RateLimitPolicy): RateLimitStore {
    return memoryQuota(policy, this.#now, this.#maxEntries);
  }

  incrBy(key: string, by: number): Promise<number> {
    const entry = this.#live(key);
    const current = entry === undefined ? 0 : Number(entry.value);
    const next = (Number.isFinite(current) ? current : 0) + by;
    // Preserve the existing expiry: INCR on a key with a TTL keeps the TTL.
    this.#entries.delete(key);
    this.#entries.set(key, { value: String(next), expiresAt: entry?.expiresAt ?? null });
    this.#evict();
    return Promise.resolve(next);
  }

  expire(key: string, ttlSeconds: number): Promise<boolean> {
    const entry = this.#live(key);
    if (entry === undefined) return Promise.resolve(false);
    entry.expiresAt = this.#now() + ttlSeconds * 1000;
    return Promise.resolve(true);
  }

  publish(channel: string, message: string): Promise<void> {
    const subscribers = this.#channels.get(channel);
    if (subscribers === undefined) return Promise.resolve();
    // Snapshot: a handler may unsubscribe itself while we are delivering.
    for (const handler of [...subscribers]) {
      try {
        handler(message);
      } catch {
        // One broken subscriber (a closed SSE stream, say) must not stop the
        // fanout to everyone else on the channel.
      }
    }
    return Promise.resolve();
  }

  subscribe(channel: string, handler: CacheSubscriber): Promise<() => Promise<void>> {
    let subscribers = this.#channels.get(channel);
    if (subscribers === undefined) {
      subscribers = new Set();
      this.#channels.set(channel, subscribers);
    }
    subscribers.add(handler);
    return Promise.resolve(() => {
      const set = this.#channels.get(channel);
      set?.delete(handler);
      if (set !== undefined && set.size === 0) this.#channels.delete(channel);
      return Promise.resolve();
    });
  }

  close(): Promise<void> {
    this.#entries.clear();
    this.#channels.clear();
    return Promise.resolve();
  }
}
