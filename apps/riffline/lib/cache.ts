import { type Cache, createCache, MemoryAdapter, RedisAdapter } from "@fast/cache";

/**
 * The app's cache and event bus.
 *
 * Memory by default, so `bun dev` works with nothing installed. Setting
 * REDIS_URL switches both the cache and the pub/sub fanout to Redis, which is
 * what makes the SSE stream work across more than one server process: an
 * in-process bus only reaches the readers connected to the process that handled
 * the write.
 */
const adapter =
  process.env.REDIS_URL === undefined
    ? new MemoryAdapter({ maxEntries: 20_000 })
    : new RedisAdapter({ url: process.env.REDIS_URL });

export const cache: Cache = createCache({ adapter, namespace: "riffline" });

export const usingRedis = process.env.REDIS_URL !== undefined;
