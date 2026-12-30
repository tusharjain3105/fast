---
title: "Cache"
---

# Cache

A cache with a memory backend and a Redis backend behind one interface.

## API

```ts
import { createCache, MemoryAdapter, RedisAdapter } from "@fast/cache";

interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  remember<T>(key: string, fn: () => Promise<T>, options?: RememberOptions): Promise<T>;
  bump(tag: string): Promise<void>;
  // plus subscribe/publish where the adapter supports it
}
```

Adapters:

```ts
new MemoryAdapter(options?: MemoryAdapterOptions)   // LRU with TTL
new RedisAdapter(options?: RedisAdapterOptions)

interface RedisAdapterOptions {
  url?: string;
  client?: BunRedisLike;            // inject the command connection
  createClient?: () => BunRedisLike; // inject both connections, including pub/sub
}
```

`RedisAdapter` uses Bun's native `Bun.RedisClient`, so there is no npm Redis dependency.

## Why

**The envelope.** A cached `null` and a cache miss are different facts, and a naive implementation cannot tell them apart because both come back as nullish. Values are stored wrapped, so `get` can return `undefined` for a miss and a genuine `null` for a hit whose value is null. Without that, a query that legitimately returns nothing gets re-run on every request forever.

**Single-flight `remember`.** Ten concurrent requests for a cold key would otherwise run the expensive function ten times, all of them at the moment the cache is least able to help. `remember` runs it once and hands the same promise to the other nine.

**Version-tagged `bump` instead of pattern deletion.** Invalidating "everything about user 7" by scanning for a key pattern is slow on a large keyspace and, in Redis, a foot-gun. Tagging keys with a version and incrementing the version makes invalidation one write, and the old entries expire on their own.

**Two adapters with one contract, tested as one.** `adapter-contract.test.ts` runs the same behaviours against both backends, so "works in memory, breaks in Redis" is caught rather than discovered in production.

**`createClient` exists because of a test.** `RedisAdapterOptions.client` covered the command connection only, and `subscribe()` always opened its own, so the entire pub/sub path was unreachable without a live server. The factory covers both. Every real bug in this adapter has been in the command translation: Bun's `mget` takes varargs where ioredis takes an array and throws otherwise, `EX` needs whole seconds so a sub-second ttl must round up rather than floor to zero, and `expire` answers 1 or 0 rather than a boolean. All three are pinned by tests that need no server.

## How to use

```ts
// lib/cache.ts
import { createCache, MemoryAdapter, RedisAdapter } from "@fast/cache";

export const cache = createCache({
  adapter: process.env.REDIS_URL
    ? new RedisAdapter({ url: process.env.REDIS_URL })
    : new MemoryAdapter({ maxSize: 5000 }),
});
```

Read the URL from the environment, never from a literal. That rule applies to every credential in this codebase.

```ts
const feed = await cache.remember(
  `feed:${userId}:v${await cache.version("feed")}`,
  () => buildFeed(db, userId),
  { ttlSeconds: 30 },
);
```

```ts
await cache.bump("feed"); // every feed key is now stale, one write
```

Memory is per process. Two servers behind a load balancer have two caches and will disagree, which is fine for a request-scoped memo and wrong for anything a user can observe changing.

A cached value is shared by every visitor, whatever the adapter, so never cache anything that came from `csrfToken()`, a session or a cookie: the next visitor would get the first one's token or data. Fast cannot detect this inside `remember()`, so it is yours to keep out (see [CSRF tokens](/docs/server/security-headers)).

## Compared with

|                 | Fast                            | Next.js                                          | Astro         | TanStack Start                                |
| --------------- | ------------------------------- | ------------------------------------------------ | ------------- | --------------------------------------------- |
| Cache primitive | `@fast/cache`, explicit calls   | `fetch` cache, `unstable_cache`, `revalidateTag` | None built in | TanStack Query on the client; server is yours |
| Backends        | Memory and Redis, one interface | Framework-managed, pluggable via a cache handler |               | Yours                                         |
| Invalidation    | `bump(tag)`, or `del`           | `revalidateTag`, `revalidatePath`                |               | Manual                                        |
| Single-flight   | Yes, in `remember`              | Yes, request deduplication                       |               | Yes, in the query cache                       |
| Distributed     | Redis adapter                   | Deployment dependent                             |               | Yours                                         |

Next's caching is deeply integrated and mostly invisible: `fetch` is cached by default, tags attach to fetches, and `revalidateTag` reaches every replica through the deployment platform. That is more capable than `@fast/cache` and considerably less explicit, which is the trade. Next's cache semantics have also changed shape more than once across versions, and an explicit `cache.remember(...)` call has the advantage that you can read what it does.

Neither Astro nor TanStack Start ships a server-side cache, so this is a real batteries-included win for Fast, in the same category as the [realtime](/docs/realtime/realtime) support.

## Examples

Caching an expensive ranking computation:

```ts
export async function trendingHashtags(): Promise<Tag[]> {
  return cache.remember("hashtags:trending", () => computeTrending(db), { ttlSeconds: 120 });
}
```

Per-user keys with tag invalidation:

```ts
const key = `profile:${handle}:v${await cache.version("profiles")}`;
const profile = await cache.remember(key, () => loadProfile(db, handle), { ttlSeconds: 300 });

// after any profile edit
await cache.bump("profiles");
```

Testing against the memory adapter with no infrastructure:

```ts
const cache = createCache({ adapter: new MemoryAdapter({ maxSize: 10 }) });
await cache.set("k", null);
expect(await cache.get("k")).toBe(null); // a hit, not a miss
expect(await cache.get("absent")).toBe(undefined);
```

Injecting a fake client to assert what the adapter sends:

```ts
const adapter = new RedisAdapter({ createClient: () => fakeClient() });
await adapter.set("k", "v", 0.4);
expect(calls).toEqual([{ method: "set", args: ["k", "v", "EX", 1] }]); // rounds up, not down
```

Running the full contract against a real server:

```bash
docker run --rm -p 6379:6379 redis:7-alpine
bun test packages/cache
```

## Atomic rate limit counters

Create one store per policy at startup and share it across requests.

```ts
import { MemoryAdapter } from "@fast/cache";

const store = new MemoryAdapter().rateLimitStore({
  namespace: "support:ticket-create",
  windowMs: 60_000,
  max: 30,
});
```

Call `await store.consume(accountId)` with a server-verified identity.
An allowed decision consumes one unit and returns `remaining` and `retryAfterMs: 0`.
A refusal consumes nothing. Wait at least `retryAfterMs` before trying again.
Concurrent traffic can consume newly available units first.

The counter weights the previous fixed window by the fraction of the current
window still to run. It approximates a sliding window. Each memory store is
independent, lasts for the process lifetime and uses the adapter's `maxEntries`
as its own bound. A full store refuses new identities with an error until a
counter expires. Handle storage errors explicitly and keep protected operations
closed while the store is unavailable.

For multiple processes use `new RedisAdapter({ url }).rateLimitStore(policy)`.
Use a unique namespace per application and operation. Processes with the same
namespace, window and maximum share counters. Use Redis 7 or later with EVAL,
TIME, HMGET, HSET and PEXPIREAT permitted and a no-eviction policy. The script
uses the Redis clock. Idle keys expire after the following window.

This API counts requests only. It does not install HTTP middleware or change
any route by default.

To limit requests under `routes/api`, add `routes/api/_middleware.ts`:

```ts
import { rateLimit } from "@fast/core/server";

export default rateLimit({ window: "1m", max: 60 });
```

The default counter is per process and uses the socket IP unless you explicitly
configure `server.trustProxy`. For multiple workers, pass a RedisAdapter as
`store` and set a distinct `namespace` per app and policy. Responses are
uncacheable and include RateLimit and RateLimit-Policy on quota decisions.
A full bucket returns 429 with Retry-After in seconds. Missing identity or
a failed or stalled store returns 503 before the handler runs. The default
shared store wait is 1500 ms (`storeTimeoutMs`). A timed-out operation may
still count against the quota.
