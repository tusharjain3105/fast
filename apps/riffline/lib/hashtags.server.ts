// Server-only: reads the database directly.
//
// The `.server` suffix is what keeps this out of the client bundle. The route
// that imports it holds both a page and its handlers in one file, so without
// the marker every import reachable from those handlers, this module and the
// SQLite driver behind it, would follow the page into the browser.
import { db } from "./db";

export interface TrendingTag {
  tag: string;
  riffs: number;
  reactions: number;
  followers: number;
}

/**
 * Hashtags ranked by recent activity.
 *
 * Counts are scoped to live riffs: a tag kept afloat by deleted content is not
 * trending, it is a tombstone.
 */
export function trendingHashtags(limit = 20): TrendingTag[] {
  return db
    .query(
      `SELECT h.tag AS tag,
              COUNT(DISTINCT rh.riff_id) AS riffs,
              COUNT(DISTINCT rx.id)      AS reactions,
              COUNT(DISTINCT hf.user_id) AS followers
       FROM hashtags h
       JOIN riff_hashtags rh ON rh.hashtag_id = h.id
       JOIN riffs r          ON r.id = rh.riff_id AND r.deleted_at IS NULL
       LEFT JOIN reactions rx      ON rx.riff_id = r.id AND rx.user_id <> r.author_id
       LEFT JOIN hashtag_follows hf ON hf.hashtag_id = h.id
       GROUP BY h.id
       ORDER BY riffs DESC, reactions DESC, h.tag ASC
       LIMIT ?`,
    )
    .all(limit) as TrendingTag[];
}

/**
 * Follows a tag on behalf of the signed-in reader.
 *
 * The whole handler body lives here rather than in the route file so the route
 * imports nothing server-only except through this module. That is the point of
 * the marker: one import to stub, and a reader of the page file can see at a
 * glance which line is server-side.
 */
export async function followTagForRequest(request: Request, tag: string): Promise<Response> {
  const { requireUser, toActor } = await import("./auth");
  const { errorResponse, json } = await import("./http");
  const { RiffError } = await import("../domain/errors");
  const { followHashtag } = await import("../domain/follows");
  const { can } = await import("../domain/rbac");

  try {
    const user = await requireUser(request);
    if (!can(toActor(user), "follow:create")) {
      throw new RiffError("forbidden", "Your account cannot follow right now.");
    }
    followHashtag(db, user.id, tag);
    return json({ following: true, tag: tag.replace(/^#+/, "").toLowerCase() });
  } catch (error) {
    return errorResponse(error);
  }
}

/** The JSON body of a trending-tags response. */
export function trendingResponse(limitRaw: string | undefined): Response {
  const limit = Math.min(Math.max(1, Number.parseInt(limitRaw ?? "", 10) || 20), 50);
  return new Response(JSON.stringify({ tags: trendingHashtags(limit) }), {
    headers: { "Content-Type": "application/json" },
  });
}
