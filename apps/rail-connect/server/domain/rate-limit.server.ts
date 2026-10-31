// A sliding-window counter in SQLite (Fast has no rate limiting yet: PRD-146). The check and
// the insert share one immediate transaction, so parallel requests cannot all slip under.
import type { Database } from "bun:sqlite";

export function rateLimit(
  database: Database,
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): boolean {
  return database
    .transaction(() => {
      database.run("DELETE FROM rate_hits WHERE at <= ?", [now - windowMs]);
      const { n } = database
        .query("SELECT count(*) AS n FROM rate_hits WHERE key = ?")
        .get(key) as { n: number };
      if (n >= limit) return false;
      database.run("INSERT INTO rate_hits (key, at) VALUES (?, ?)", [key, now]);
      return true;
    })
    .immediate();
}

/** The client's address as the nearest proxy reports it; "direct" without one. */
export function clientKey(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "direct";
}
