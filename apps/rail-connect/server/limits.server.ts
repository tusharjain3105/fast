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
  if (!Number.isInteger(hops) || hops < 1) return "direct";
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

/**
 * Why this deploy cannot serve, or null. Without RAIL_TRUSTED_PROXY_HOPS every anonymous visitor
 * shares one bucket, so one busy client would lock everyone out of PNR and the planner: production
 * must say how many proxies are in front, 0 to accept the shared bucket on purpose.
 */
export function deployProblem(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env.NODE_ENV !== "production") return null;
  const hops = env.RAIL_TRUSTED_PROXY_HOPS;
  if (hops !== undefined && /^\d+$/.test(hops)) return null;
  return "Set RAIL_TRUSTED_PROXY_HOPS to the number of proxies in front of the app (0 if none) before starting.";
}

/** A refusal when this address has asked for too many sign-in codes, else null (and counted). */
export function signInCodeRefusal(
  request: Request | undefined,
  env: Record<string, string | undefined> = process.env,
  now: number = Date.now(),
): string | null {
  if (request === undefined) return null;
  const result = hit(`signInCodes:addr:${clientAddress(request, env)}`, limits.signInCodes, now);
  if (result.allowed) return null;
  const minutes = Math.ceil(result.retryAfter / 60);
  return `Too many sign-in codes were asked for from this network. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
