import { MemoryAdapter } from "./adapters/memory";
import type { CacheAdapter } from "./adapters/types";

export interface CacheOptions {
  adapter?: CacheAdapter;
  /** Key prefix, so several caches can share one Redis without colliding. */
  namespace?: string;
}

export interface RememberOptions {
  /**
   * Invalidation group. Tagged keys carry the tag's version counter, so
   * `bump(tag)` retires every key in the group at once.
   */
  tag?: string;
}

export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  del(...keys: string[]): Promise<number>;
  incr(key: string, by?: number): Promise<number>;
  /** Read-through with single-flight: concurrent misses share one loader run. */
  remember<T>(
    key: string,
    ttlSeconds: number,
    load: () => Promise<T>,
    options?: RememberOptions,
  ): Promise<T>;
  /** Retires every key tagged with `tag`. O(1) - no key scan. */
  bump(tag: string): Promise<number>;
  publish<T>(channel: string, payload: T): Promise<void>;
  subscribe<T>(channel: string, handler: (payload: T) => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

// Values go through a one-element envelope so `null` survives the round trip as
// a cached value rather than reading back as a miss. Without it, "this user has
// no profile" could never be cached: every request would re-run the miss path.
type Envelope<T> = [T];

export function createCache(options: CacheOptions = {}): Cache {
  const adapter = options.adapter ?? new MemoryAdapter();
  const prefix = options.namespace === undefined ? "" : `${options.namespace}:`;

  // In-flight loader promises, keyed by resolved cache key. This is per-process
  // even on Redis: it collapses the stampede within one server, which is where
  // the thundering herd actually originates.
  const inFlight = new Map<string, Promise<unknown>>();
  const tagVersions = new Map<string, number>();

  function k(key: string): string {
    return `${prefix}${key}`;
  }

  async function tagVersion(tag: string): Promise<number> {
    const cached = tagVersions.get(tag);
    if (cached !== undefined) return cached;
    const raw = await adapter.get(k(`__tag__:${tag}`));
    const version = raw === undefined ? 0 : Number(raw);
    const safe = Number.isFinite(version) ? version : 0;
    tagVersions.set(tag, safe);
    return safe;
  }

  async function resolveKey(key: string, tag: string | undefined): Promise<string> {
    if (tag === undefined) return k(key);
    return `${k(key)}@${tag}.${await tagVersion(tag)}`;
  }

  async function get<T>(key: string): Promise<T | undefined> {
    const raw = await adapter.get(k(key));
    if (raw === undefined) return undefined;
    return decode<T>(raw);
  }

  function decode<T>(raw: string): T | undefined {
    try {
      return (JSON.parse(raw) as Envelope<T>)[0];
    } catch {
      // A corrupt or foreign entry reads as a miss rather than crashing the
      // request; the next write overwrites it.
      return undefined;
    }
  }

  async function set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    await adapter.set(k(key), JSON.stringify([value] satisfies Envelope<T>), ttlSeconds);
  }

  return {
    get,
    set,

    del(...keys: string[]): Promise<number> {
      return adapter.del(...keys.map(k));
    },

    incr(key: string, by = 1): Promise<number> {
      return adapter.incrBy(k(key), by);
    },

    async remember<T>(
      key: string,
      ttlSeconds: number,
      load: () => Promise<T>,
      rememberOptions?: RememberOptions,
    ): Promise<T> {
      const resolved = await resolveKey(key, rememberOptions?.tag);

      const raw = await adapter.get(resolved);
      if (raw !== undefined) {
        const decoded = decode<T>(raw);
        if (decoded !== undefined || raw === "[null]") return decoded as T;
      }

      const pending = inFlight.get(resolved);
      if (pending !== undefined) return pending as Promise<T>;

      const run = (async () => {
        const value = await load();
        await adapter.set(resolved, JSON.stringify([value] satisfies Envelope<T>), ttlSeconds);
        return value;
      })().finally(() => {
        // Cleared whether it resolved or threw: a transient database error must
        // not latch, and the next caller should get a fresh attempt.
        inFlight.delete(resolved);
      });

      inFlight.set(resolved, run);
      return run;
    },

    async bump(tag: string): Promise<number> {
      const next = await adapter.incrBy(k(`__tag__:${tag}`), 1);
      tagVersions.set(tag, next);
      return next;
    },

    publish<T>(channel: string, payload: T): Promise<void> {
      // Channels are deliberately not namespaced: pub/sub is the cross-cutting
      // seam other processes subscribe to, and prefixing it would hide the
      // channel behind an implementation detail of this cache instance.
      return adapter.publish(channel, JSON.stringify(payload));
    },

    subscribe<T>(channel: string, handler: (payload: T) => void): Promise<() => Promise<void>> {
      return adapter.subscribe(channel, (message) => {
        let parsed: T;
        try {
          parsed = JSON.parse(message) as T;
        } catch {
          // Anything else publishing non-JSON on this channel is not our
          // problem to crash over.
          return;
        }
        handler(parsed);
      });
    },

    close(): Promise<void> {
      inFlight.clear();
      tagVersions.clear();
      return adapter.close();
    },
  };
}
