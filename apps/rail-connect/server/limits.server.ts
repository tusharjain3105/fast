// Sliding-window limits in SQLite (Fast has no rate limiting yet: PRD-146). The check and the
// insert share one immediate transaction, so parallel requests cannot all slip under.
import { error, Fast } from "@fast/core";

import {
  type LimitName,
  type LimitRule,
  limits,
  LONGEST_WINDOW_MS,
} from "../configs/limits.config";
import db from "../db";
import { currentUser } from "./auth/session.server";

export interface LimitResult {
  allowed: boolean;
  /** Seconds until the oldest counted hit leaves the window; 0 when allowed. */
  retryAfter: number;
}

export function hit(
  key: string,
  rule: LimitRule,
  now: number = Date.now(),
  database = db._db,
): LimitResult {
  return database
    .transaction((): LimitResult => {
      // Only this key's old rows: other keys may count over a longer window.
      database.run("DELETE FROM rate_hits WHERE key = ? AND at <= ?", [key, now - rule.windowMs]);
      const counted = database
        .query("SELECT count(*) AS n, min(at) AS oldest FROM rate_hits WHERE key = ?")
        .get(key) as { n: number; oldest: number | null };
      if (counted.n >= rule.limit) {
        const freesAt = (counted.oldest ?? now) + rule.windowMs;
        return { allowed: false, retryAfter: Math.max(1, Math.ceil((freesAt - now) / 1000)) };
      }
      database.run("INSERT INTO rate_hits (key, at) VALUES (?, ?)", [key, now]);
      return { allowed: true, retryAfter: 0 };
    })
    .immediate();
}

/** Drops hits no rule still counts; the clock calls it, so the table stays small. */
export function sweepLimits(now: number = Date.now(), database = db._db): void {
  database.run("DELETE FROM rate_hits WHERE at <= ?", [now - LONGEST_WINDOW_MS]);
}

let warned = false;

// Without a trusted proxy every anonymous caller shares one bucket: fine on a laptop, wrong in
// production, where one busy visitor would slow everyone's planner.
function warnSharedBucket(env: Record<string, string | undefined>): void {
  if (warned || env.NODE_ENV !== "production") return;
  warned = true;
  console.warn(
    "[limits] RAIL_TRUSTED_PROXY_HOPS is not set: anonymous visitors share one rate-limit bucket. " +
      "Set it to the number of proxies in front of the app.",
  );
}

/**
 * The client's address. Fast does not expose the socket's address (docs/gaps.md), and
 * X-Forwarded-For is whatever the client wrote unless a proxy we run appended to it, so it is
 * read only when RAIL_TRUSTED_PROXY_HOPS says how many of our proxies sit in front: the entry
 * that many places from the right is the address the outermost of them saw.
 */
export function clientAddress(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): string {
  const hops = Number(env.RAIL_TRUSTED_PROXY_HOPS ?? 0);
  if (!Number.isInteger(hops) || hops < 1) {
    warnSharedBucket(env);
    return "direct";
  }
  const chain = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  return chain.at(-hops) ?? chain[0] ?? "direct";
}

/** The caller a limit counts: the signed-in user, else the address. */
function callerKey(request: Request): string {
  const user = currentUser();
  return user === null ? `addr:${clientAddress(request)}` : `user:${user.id}`;
}

export function limitMessage(retryAfter: number): string {
  return `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}.`;
}

/** For routes: a 429 to answer with, or null when within the limit. */
export function overLimit(name: LimitName, request: Request): Response | null {
  const result = hit(`${name}:${callerKey(request)}`, limits[name]);
  if (result.allowed) return null;
  return Response.json(
    { error: limitMessage(result.retryAfter) },
    { status: 429, headers: { "Retry-After": String(result.retryAfter) } },
  );
}

/** PNR lookups count per address even when signed in: the lookup is public, sweeping is the risk. */
export function pnrLookupAllowed(request: Request): void {
  const result = hit(`pnr:addr:${clientAddress(request)}`, limits.pnr);
  if (!result.allowed) throw error(429, limitMessage(result.retryAfter));
}

/** For rpcs and loaders: throws a 429 when the caller is over the limit. */
export function withinLimit(name: LimitName): void {
  const request = Fast.server?.request;
  if (request === undefined) return;
  const result = hit(`${name}:${callerKey(request)}`, limits[name]);
  if (!result.allowed) throw error(429, limitMessage(result.retryAfter));
}
