export interface RateLimitPolicy {
  /** Stable, distinct name for the protected operation across all processes. */
  namespace: string;
  windowMs: number;
  max: number;
}
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Time until one request fits if no other requests are accepted. Zero on success. */
  retryAfterMs: number;
}
export interface RateLimitStore {
  consume(identity: string): Promise<RateLimitResult>;
}

function validatePolicy({ namespace, windowMs, max }: RateLimitPolicy): void {
  if (
    typeof namespace !== "string" ||
    !namespace.trim() ||
    !Number.isSafeInteger(windowMs) ||
    windowMs < 1 ||
    !Number.isSafeInteger(max) ||
    max < 1 ||
    !Number.isSafeInteger((max + 1) * windowMs)
  )
    throw new RangeError("Invalid rate limit policy");
}

function identityKey(identity: string): string {
  if (typeof identity !== "string" || !identity.length)
    throw new TypeError("Missing rate limit identity");
  return new Bun.CryptoHasher("sha256").update(identity).digest("hex");
}

// Count in request-milliseconds to avoid rounding a fractional previous window down.
// The current bucket cannot decay until the next boundary. If it is full, wait
// through the boundary and then until one of its requests has decayed.
function decision(
  allowed: boolean,
  previous: number,
  current: number,
  elapsed: number,
  windowMs: number,
  max: number,
): RateLimitResult {
  const available = (max - current) * windowMs - previous * (windowMs - elapsed);
  if (allowed) return { allowed, remaining: Math.floor(available / windowMs), retryAfterMs: 0 };
  const retryAfterMs =
    current === max
      ? windowMs - elapsed + Math.ceil(windowMs / max)
      : Math.ceil((windowMs - available) / previous);
  return { allowed, remaining: 0, retryAfterMs };
}

interface Bucket {
  start: number;
  previous: number;
  current: number;
}

export function memoryQuota(
  policy: RateLimitPolicy,
  now: () => number,
  capacity: number,
): RateLimitStore {
  validatePolicy(policy);
  if (!Number.isSafeInteger(capacity) || capacity < 1)
    throw new RangeError("Invalid rate limit capacity");
  const { windowMs, max } = policy;
  const buckets = new Map<string, Bucket>();
  let latest = 0;
  return {
    async consume(identity) {
      const key = identityKey(identity);
      // No await between reading and updating. A clock correction must not mint a fresh bucket.
      const timestamp = now();
      if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error("Invalid quota clock");
      latest = Math.max(latest, timestamp);
      const elapsed = latest % windowMs;
      const start = latest - elapsed;
      const last = buckets.get(key);
      const previous =
        last?.start === start ? last.previous : last?.start === start - windowMs ? last.current : 0;
      const current = last?.start === start ? last.current : 0;
      if ((current + 1) * windowMs + previous * (windowMs - elapsed) > max * windowMs)
        return decision(false, previous, current, elapsed, windowMs, max);
      if (!last && buckets.size >= capacity) {
        // Entries are ordered by last acceptance. Expire one idle key per insertion,
        // never evict a live counter just because a new identity arrived.
        const oldest = buckets.entries().next().value;
        if (!oldest || oldest[1].start > start - 2 * windowMs)
          throw new Error("Rate limit store at capacity");
        buckets.delete(oldest[0]);
      }
      buckets.delete(key);
      buckets.set(key, { start, previous, current: current + 1 });
      return decision(true, previous, current + 1, elapsed, windowMs, max);
    },
  };
}

// One server-side operation for the read, decision, write and expiry. All workers
// use Redis time. A denial neither extends the expiry nor changes either counter.
const CONSUME = `
local clock = redis.call('TIME')
local now = tonumber(clock[1])*1000 + math.floor(tonumber(clock[2])/1000)
local window, capacity = tonumber(ARGV[1]), tonumber(ARGV[2])
local elapsed = now % window
local start = now - elapsed
local row = redis.call('HMGET', KEYS[1], 'start', 'previous', 'current')
local last = tonumber(row[1])
local previous, current = 0, 0
if last and last > start then return redis.error_reply('Quota clock moved backwards') end
if last == start then
  previous, current = tonumber(row[2]), tonumber(row[3])
elseif last == start-window then
  previous = tonumber(row[3])
end
if (current+1)*window + previous*(window-elapsed) > capacity*window then
  return {0,previous,current,elapsed}
end
current = current+1
redis.call('HSET',KEYS[1],'start',start,'previous',previous,'current',current)
redis.call('PEXPIREAT',KEYS[1],start+2*window)
return {1,previous,current,elapsed}
`;

export function redisQuota(
  policy: RateLimitPolicy,
  execute: (args: string[]) => Promise<unknown>,
): RateLimitStore {
  validatePolicy(policy);
  const { namespace, windowMs, max } = policy;
  const prefix = "fast:quota:" + identityKey(namespace) + ":" + windowMs + ":" + max + ":";
  return {
    async consume(identity) {
      const result = await execute([
        CONSUME,
        "1",
        prefix + identityKey(identity),
        String(windowMs),
        String(max),
      ]);
      if (!Array.isArray(result) || result.length !== 4 || !result.every(Number.isSafeInteger))
        throw new Error("Invalid Redis rate limit response");
      const [accepted, previous, current, elapsed] = result;
      if (
        (accepted !== 0 && accepted !== 1) ||
        previous < 0 ||
        previous > max ||
        current < 0 ||
        current > max ||
        elapsed < 0 ||
        elapsed >= windowMs ||
        (accepted === 1 && current === 0) ||
        current * windowMs + previous * (windowMs - elapsed) > max * windowMs ||
        (accepted === 0 &&
          (current + 1) * windowMs + previous * (windowMs - elapsed) <= max * windowMs)
      )
        throw new Error("Invalid Redis rate limit counters");
      return decision(accepted === 1, previous, current, elapsed, windowMs, max);
    },
  };
}
