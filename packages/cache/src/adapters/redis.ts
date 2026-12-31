import { type RateLimitPolicy, type RateLimitStore, redisQuota } from "../rate-limit";
import type { CacheAdapter, CacheSubscriber } from "./types";

/**
 * Redis backend built on Bun's native client (Bun.RedisClient, Bun >= 1.2.9).
 * No npm dependency: the client ships with the runtime.
 *
 * Command shapes are Bun's, and a few differ from ioredis/node-redis:
 *   - mget takes varargs, not an array
 *   - mget yields null for a miss, which we normalise to undefined so the
 *     adapter contract can keep null as a legitimate stored value
 *   - expire returns 1/0 rather than a boolean
 */
export interface RedisAdapterOptions {
  url?: string;
  /**
   * An already-connected command client. Covers the command connection only.
   */
  client?: BunRedisLike;
  /**
   * How to open a connection.
   *
   * Both connections go through this, so the pub/sub path is reachable in a
   * test. `client` alone could not do that: subscribing always opens its own
   * link, so an injected client left that half of the adapter untestable
   * without a live server.
   */
  createClient?: () => BunRedisLike;
}

/** The slice of Bun.RedisClient this adapter uses. */
export interface BunRedisLike {
  readonly connected?: boolean;
  send?(command: string, args: string[]): Promise<unknown>;
  connect(): Promise<unknown>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: (string | number)[]): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  mget(...keys: string[]): Promise<(string | null)[]>;
  incrby(key: string, by: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  publish(channel: string, message: string): Promise<unknown>;
  subscribe(channel: string, handler: (message: string, channel: string) => void): Promise<unknown>;
  unsubscribe(
    channel: string,
    handler: (message: string, channel: string) => void,
  ): Promise<unknown>;
  close(): void;
}

type RedisCtor = new (url: string) => BunRedisLike;

export class RedisAdapter implements CacheAdapter {
  readonly #url: string;
  readonly #createClient: (() => BunRedisLike) | undefined;
  #client: BunRedisLike | null;
  #connecting: Promise<BunRedisLike> | null = null;
  /**
   * Subscriptions get their own connection. Bun negotiates RESP3, so a single
   * connection can technically mix subscribe with normal commands, but an older
   * server speaking RESP2 will reject every non-pubsub command on a subscribed
   * connection. A dedicated link costs one socket and removes the question.
   */
  #subscriber: BunRedisLike | null = null;

  constructor(options: RedisAdapterOptions = {}) {
    this.#url = options.url ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
    this.#createClient = options.createClient;
    this.#client = options.client ?? null;
  }

  #newClient(): BunRedisLike {
    if (this.#createClient !== undefined) return this.#createClient();
    const Ctor = (globalThis as unknown as { Bun?: { RedisClient?: RedisCtor } }).Bun?.RedisClient;
    if (Ctor === undefined) {
      throw new Error("@fast/cache: the redis adapter needs Bun >= 1.2.9 (Bun.RedisClient).");
    }
    return new Ctor(this.#url);
  }

  async #conn(): Promise<BunRedisLike> {
    if (this.#client !== null) return this.#client;
    // Collapse concurrent first-use into a single connect, so a burst of
    // requests at boot opens one connection rather than one per request.
    this.#connecting ??= (async () => {
      const client = this.#newClient();
      await client.connect();
      this.#client = client;
      return client;
    })();
    try {
      return await this.#connecting;
    } finally {
      this.#connecting = null;
    }
  }

  async get(key: string): Promise<string | undefined> {
    const value = await (await this.#conn()).get(key);
    return value === null ? undefined : value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return;
    const client = await this.#conn();
    if (ttlSeconds === undefined) await client.set(key, value);
    // EX takes whole seconds; a sub-second ttl would floor to 0, which Redis
    // rejects outright, so round up to the smallest ttl it will accept.
    else await client.set(key, value, "EX", Math.max(1, Math.ceil(ttlSeconds)));
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return (await this.#conn()).del(...keys);
  }

  async mget(keys: string[]): Promise<(string | undefined)[]> {
    if (keys.length === 0) return [];
    const values = await (await this.#conn()).mget(...keys);
    return values.map((v) => (v === null ? undefined : v));
  }

  rateLimitStore(policy: RateLimitPolicy): RateLimitStore {
    return redisQuota(policy, async (args) => {
      const client = await this.#conn();
      // Never queue a quota decision for replay after the caller has gone away.
      if (client.connected === false) throw new Error("Rate limit store disconnected");
      if (!client.send) throw new Error("Rate limiting requires Redis EVAL support");
      return client.send("EVAL", args);
    });
  }

  async incrBy(key: string, by: number): Promise<number> {
    return (await this.#conn()).incrby(key, by);
  }

  async expire(key: string, ttlSeconds: number): Promise<boolean> {
    return (await (await this.#conn()).expire(key, Math.max(1, Math.ceil(ttlSeconds)))) === 1;
  }

  async publish(channel: string, message: string): Promise<void> {
    await (await this.#conn()).publish(channel, message);
  }

  async subscribe(channel: string, handler: CacheSubscriber): Promise<() => Promise<void>> {
    if (this.#subscriber === null) {
      const client = this.#newClient();
      await client.connect();
      this.#subscriber = client;
    }
    const subscriber = this.#subscriber;
    const wrapped = (message: string): void => {
      try {
        handler(message);
      } catch {
        // One broken subscriber must not take down the connection's dispatch.
      }
    };
    await subscriber.subscribe(channel, wrapped);
    return async () => {
      await subscriber.unsubscribe(channel, wrapped);
    };
  }

  async close(): Promise<void> {
    this.#client?.close();
    this.#subscriber?.close();
    this.#client = null;
    this.#subscriber = null;
  }
}
