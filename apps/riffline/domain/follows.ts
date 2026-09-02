import type { Database } from "bun:sqlite";

import { RiffError } from "./errors";
import { extractHashtags } from "./hashtags";

/**
 * Normalises free-text tag input from the follow form.
 *
 * The form is a text field, so "#Rust", "rust" and "  " all arrive here. Rather
 * than a second, subtly different validator, this runs the same extractor the
 * composer uses: whatever `extractHashtags` would pick out of "#<input>" is the
 * tag, and anything it rejects is rejected here too. One rule, one place.
 */
function normaliseTag(raw: string): string {
  const bare = raw.trim().replace(/^#+/, "");
  const [tag] = extractHashtags(`#${bare}`);
  if (tag === undefined) {
    throw new RiffError("invalid", `"${raw.trim()}" is not a usable hashtag.`);
  }
  // The extractor stops at the first invalid character, so "two words" would
  // silently become "two". Reject rather than follow something unasked for.
  if (tag !== bare.toLowerCase()) {
    throw new RiffError("invalid", `"${raw.trim()}" is not a usable hashtag.`);
  }
  return tag;
}

export function followUser(database: Database, followerId: number, followeeId: number): boolean {
  if (followerId === followeeId) {
    throw new RiffError("invalid", "You cannot follow yourself.");
  }
  const exists = database.query("SELECT 1 AS ok FROM users WHERE id = ?").get(followeeId);
  if (exists === null) throw new RiffError("not-found", "That account does not exist.");

  const result = database.run(
    "INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)",
    [followerId, followeeId, new Date().toISOString()],
  );
  return result.changes > 0;
}

export function unfollowUser(database: Database, followerId: number, followeeId: number): boolean {
  const result = database.run("DELETE FROM follows WHERE follower_id = ? AND followee_id = ?", [
    followerId,
    followeeId,
  ]);
  return result.changes > 0;
}

export function isFollowing(database: Database, followerId: number, followeeId: number): boolean {
  return (
    database
      .query("SELECT 1 AS ok FROM follows WHERE follower_id = ? AND followee_id = ?")
      .get(followerId, followeeId) !== null
  );
}

export function followingUserIds(database: Database, userId: number): number[] {
  const rows = database
    .query("SELECT followee_id FROM follows WHERE follower_id = ? ORDER BY followee_id")
    .all(userId) as { followee_id: number }[];
  return rows.map((r) => r.followee_id);
}

export function followCounts(
  database: Database,
  userId: number,
): { followers: number; following: number } {
  const followers = database
    .query("SELECT COUNT(*) AS n FROM follows WHERE followee_id = ?")
    .get(userId) as { n: number };
  const following = database
    .query("SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?")
    .get(userId) as { n: number };
  return { followers: followers.n, following: following.n };
}

export function followHashtag(database: Database, userId: number, rawTag: string): boolean {
  const tag = normaliseTag(rawTag);
  return database.transaction(() => {
    database.run("INSERT OR IGNORE INTO hashtags (tag, created_at) VALUES (?, ?)", [
      tag,
      new Date().toISOString(),
    ]);
    const row = database.query("SELECT id FROM hashtags WHERE tag = ?").get(tag) as { id: number };
    const result = database.run(
      "INSERT OR IGNORE INTO hashtag_follows (user_id, hashtag_id, created_at) VALUES (?, ?, ?)",
      [userId, row.id, new Date().toISOString()],
    );
    return result.changes > 0;
  })();
}

export function unfollowHashtag(database: Database, userId: number, rawTag: string): boolean {
  const tag = normaliseTag(rawTag);
  const row = database.query("SELECT id FROM hashtags WHERE tag = ?").get(tag) as {
    id: number;
  } | null;
  // A tag nobody has ever used is not an error to unfollow; it is just nothing.
  if (row === null) return false;
  const result = database.run("DELETE FROM hashtag_follows WHERE user_id = ? AND hashtag_id = ?", [
    userId,
    row.id,
  ]);
  return result.changes > 0;
}

export function followedHashtags(database: Database, userId: number): string[] {
  const rows = database
    .query(
      `SELECT h.tag FROM hashtag_follows hf
       JOIN hashtags h ON h.id = hf.hashtag_id
       WHERE hf.user_id = ? ORDER BY h.tag`,
    )
    .all(userId) as { tag: string }[];
  return rows.map((r) => r.tag);
}

export function followedHashtagIds(database: Database, userId: number): number[] {
  const rows = database
    .query("SELECT hashtag_id FROM hashtag_follows WHERE user_id = ?")
    .all(userId) as { hashtag_id: number }[];
  return rows.map((r) => r.hashtag_id);
}
