import {
  MemoryAdapter,
  type RateLimitPolicy,
  type RateLimitResult,
  type RateLimitStore,
} from "@fast/cache";

import { parseDuration } from "../flow/duration";
import { newRequestId } from "../server/hidden-error";
import type { Middleware, MiddlewareContext } from "./types";

export interface RateLimitOptions {
  window: string;
  max: number;
  /** Required with a shared adapter. Use a distinct name per app and policy. */
  namespace?: string;
  /** Maximum wait for a shared store. Defaults to 1500 milliseconds. */
  storeTimeoutMs?: number;
  store?: { rateLimitStore(policy: RateLimitPolicy): RateLimitStore };
  key?: (ctx: MiddlewareContext) => string | undefined | Promise<string | undefined>;
}

function problem(status: 429 | 503, headers: Headers): Response {
  const requestId = newRequestId();
  headers.set("X-Request-Id", requestId);
  headers.set("Content-Type", "application/problem+json");
  headers.set("Cache-Control", "no-store");
  return Response.json(
    {
      type: "about:blank",
      title: status === 429 ? "Too Many Requests" : "Service Unavailable",
      status,
      requestId,
    },
    { status, headers },
  );
}

/** Install once in a directory's _middleware.ts. The default policy is local to this instance. */
export function rateLimit(options: RateLimitOptions): Middleware {
  const { window, max, key, namespace, store } = options;
  const windowMs = typeof window === "string" ? parseDuration(window) : null;
  if (
    windowMs === null ||
    !Number.isSafeInteger(windowMs) ||
    windowMs < 1000 ||
    windowMs % 1000 !== 0
  )
    throw new RangeError("rateLimit window must be a positive whole number of seconds");
  if (!Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger((max + 1) * windowMs))
    throw new RangeError("Invalid rateLimit max");
  if (store !== undefined && !namespace?.trim())
    throw new TypeError("Set a rateLimit namespace for a shared store");
  if (key !== undefined && typeof key !== "function") throw new TypeError("Invalid rateLimit key");
  const timeout = options.storeTimeoutMs ?? 1500;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647)
    throw new RangeError("Invalid rateLimit storeTimeoutMs");
  const counter = (store ?? new MemoryAdapter()).rateLimitStore({
    namespace: namespace ?? "default",
    windowMs,
    max,
  });
  const policy = '"default";q=' + max + ";w=" + windowMs / 1000;
  return async (ctx, next) => {
    let result: RateLimitResult;
    try {
      const identity = key === undefined ? ctx.ip : await key(ctx);
      if (!identity) return problem(503, new Headers());
      if (store === undefined) result = await counter.consume(identity);
      else {
        // An unavailable backend must not hold the HTTP response indefinitely.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          result = await Promise.race([
            counter.consume(identity),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("Rate limit store timeout")), timeout);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
    } catch {
      // Never run protected code without a quota decision or disclose backend details.
      return problem(503, new Headers());
    }
    const remaining = '"default";r=' + result.remaining;
    if (!result.allowed) {
      const seconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
      return problem(
        429,
        new Headers({
          "RateLimit-Policy": policy,
          RateLimit: remaining + ";t=" + seconds,
          "Retry-After": String(seconds),
        }),
      );
    }
    // Keep application exceptions in the normal middleware error path. A fresh
    // response also supports immutable upstream headers without buffering a stream.
    const response = await next();
    const headers = new Headers(response.headers);
    headers.set("RateLimit-Policy", policy);
    headers.set("RateLimit", remaining);
    headers.set("Cache-Control", "private, no-store");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
