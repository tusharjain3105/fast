import type { Database, SQLQueryBindings } from "bun:sqlite";

import type { Cache } from "@fast/cache";

import { FEED_CACHE_TTL, FEED_FRESH_SLOTS, FEED_PAGE_SIZE } from "./limits";
import { buildFeed, type Candidate } from "./ranking";
import { reactionCounts, viewerReaction } from "./reactions";
import { getRiff, hashtagsFor, type Riff } from "./riffs";

/**
 * How many recent riffs get scored.
 *
 * Ranking the whole table would get slower every day for no benefit: the decay
 * curve puts anything outside this window at effectively zero. Bounding the
 * pool by recency keeps feed cost flat as the app grows.
 */
export const CANDIDATE_POOL_SIZE = 500;

export type FeedScope = "home" | "discover" | "tag" | "author";

export interface CandidateOptions {
  scope: FeedScope;
  /** Signed-in reader, when there is one. */
  viewerId?: number;
  /** Required by the `tag` scope. */
  tag?: string;
  /** Required by the `author` scope. */
  authorId?: number;
  poolSize?: number;
}

interface PoolRow {
  id: number;
  created_at: string;
}

function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(", ");
}

/**
 * The `where` clause and bindings for each scope.
 *
 * `home` is a set of ORs rather than a UNION or a JOIN on purpose: a riff that
 * is both by someone you follow and tagged with a topic you follow must appear
 * once, and a join across the two tables would return it twice.
 */
function scopeFilter(options: CandidateOptions): { sql: string; params: SQLQueryBindings[] } {
  switch (options.scope) {
    case "author":
      return { sql: "AND r.author_id = ?", params: [options.authorId ?? -1] };

    case "tag":
      return {
        sql: `AND EXISTS (
                SELECT 1 FROM riff_hashtags rh
                JOIN hashtags h ON h.id = rh.hashtag_id
                WHERE rh.riff_id = r.id AND h.tag = ?
              )`,
        // Tags are stored lowercased, so a query from a URL segment has to be
        // lowered to match. '#rust' in a link and '#Rust' in the body are one
        // topic.
        params: [(options.tag ?? "").trim().replace(/^#+/, "").toLowerCase()],
      };

    case "home": {
      const viewerId = options.viewerId;
      // A signed-out reader has no follow graph, so a personalised home feed
      // would be permanently empty. Show them everything instead.
      if (viewerId === undefined) return { sql: "", params: [] };
      return {
        sql: `AND (
                r.author_id = ?
                OR r.author_id IN (SELECT followee_id FROM follows WHERE follower_id = ?)
                OR EXISTS (
                  SELECT 1 FROM riff_hashtags rh
                  JOIN hashtag_follows hf ON hf.hashtag_id = rh.hashtag_id
                  WHERE rh.riff_id = r.id AND hf.user_id = ?
                )
              )`,
        params: [viewerId, viewerId, viewerId],
      };
    }

    default:
      return { sql: "", params: [] };
  }
}

/**
 * The riffs eligible for a feed, with the engagement counts ranking needs.
 *
 * Counts are fetched with one grouped query per relationship rather than a
 * correlated subquery per row: three round trips regardless of pool size,
 * instead of 1500.
 */
export function loadCandidates(database: Database, options: CandidateOptions): Candidate[] {
  const filter = scopeFilter(options);
  const poolSize = options.poolSize ?? CANDIDATE_POOL_SIZE;

  const rows = database
    .query(
      `SELECT r.id, r.created_at
       FROM riffs r
       WHERE r.deleted_at IS NULL
         AND r.parent_id IS NULL
         ${filter.sql}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ?`,
    )
    .all(...filter.params, poolSize) as PoolRow[];

  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const marks = placeholders(ids.length);

  const reactions = database
    .query(
      `SELECT rx.riff_id, rx.kind, COUNT(*) AS n
       FROM reactions rx
       JOIN riffs r ON r.id = rx.riff_id
       WHERE rx.riff_id IN (${marks})
         AND rx.user_id <> r.author_id
       GROUP BY rx.riff_id, rx.kind`,
    )
    .all(...ids) as { riff_id: number; kind: string; n: number }[];

  const replies = database
    .query(
      `SELECT parent_id AS riff_id, COUNT(*) AS n FROM riffs
       WHERE parent_id IN (${marks}) AND deleted_at IS NULL
       GROUP BY parent_id`,
    )
    .all(...ids) as { riff_id: number; n: number }[];

  const quotes = database
    .query(
      `SELECT quoted_id AS riff_id, COUNT(*) AS n FROM riffs
       WHERE quoted_id IN (${marks}) AND deleted_at IS NULL
       GROUP BY quoted_id`,
    )
    .all(...ids) as { riff_id: number; n: number }[];

  const byId = new Map<number, Candidate>(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        // SQLite stores the timestamp as ISO text; ranking works in epoch ms.
        createdAt: Date.parse(row.created_at),
        reactions: {},
        replies: 0,
        quotes: 0,
      },
    ]),
  );

  for (const row of reactions) {
    const candidate = byId.get(row.riff_id);
    if (candidate !== undefined) candidate.reactions[row.kind] = row.n;
  }
  for (const row of replies) {
    const candidate = byId.get(row.riff_id);
    if (candidate !== undefined) candidate.replies = row.n;
  }
  for (const row of quotes) {
    const candidate = byId.get(row.riff_id);
    if (candidate !== undefined) candidate.quotes = row.n;
  }

  return rows.map((row) => byId.get(row.id)!);
}

export interface FeedRiff extends Riff {
  score: number;
  hashtags: string[];
  reactions: Record<string, number>;
  viewerReaction: string | null;
  replyCount: number;
  quoteCount: number;
  /** One level of embedded quote; deeper chains link out instead. */
  quoted: Riff | null;
}

export interface FeedOptions extends CandidateOptions {
  limit?: number;
  freshSlots?: number;
  now?: number;
}

/**
 * Cache key for a feed page.
 *
 * The viewer is part of the key because `home` is personalised: without it the
 * first visitor's feed is served to everyone who follows them into the app.
 */
function feedKey(options: FeedOptions, limit: number, freshSlots: number): string {
  const parts = [
    options.scope,
    options.viewerId ?? "anon",
    options.tag ?? "",
    options.authorId ?? "",
    limit,
    freshSlots,
  ];
  return `page:${parts.join(":")}`;
}

/**
 * A ranked, hydrated page.
 *
 * Only the ranked *order* is cached, not the rendered rows. Scoring the pool is
 * the expensive part; hydration is a handful of indexed lookups. Splitting them
 * means reaction counts and your own reaction are always live, while the page
 * stops reshuffling under a reader between requests.
 */
export async function loadFeed(
  database: Database,
  cache: Cache,
  options: FeedOptions,
): Promise<FeedRiff[]> {
  const limit = options.limit ?? FEED_PAGE_SIZE;
  const freshSlots = options.freshSlots ?? FEED_FRESH_SLOTS;
  const now = options.now ?? Date.now();

  const ranked = await cache.remember(
    feedKey(options, limit, freshSlots),
    FEED_CACHE_TTL,
    () =>
      Promise.resolve(
        buildFeed(loadCandidates(database, options), { limit, freshSlots, now }).map((r) => ({
          id: r.id,
          score: r.score,
        })),
      ),
    { tag: "feed" },
  );

  const page: FeedRiff[] = [];
  for (const entry of ranked) {
    const riff = getRiff(database, entry.id);
    // The riff may have been deleted since the order was cached. Skipping keeps
    // the page one row short rather than rendering a tombstone nobody asked for.
    if (riff === null || riff.deletedAt !== null) continue;
    page.push(hydrate(database, riff, entry.score, options.viewerId));
  }
  return page;
}

function hydrate(
  database: Database,
  riff: Riff,
  score: number,
  viewerId: number | undefined,
): FeedRiff {
  const counts = database
    .query(
      `SELECT
         (SELECT COUNT(*) FROM riffs c WHERE c.parent_id = ? AND c.deleted_at IS NULL) AS replies,
         (SELECT COUNT(*) FROM riffs q WHERE q.quoted_id = ? AND q.deleted_at IS NULL) AS quotes`,
    )
    .get(riff.id, riff.id) as { replies: number; quotes: number };

  return {
    ...riff,
    score,
    hashtags: hashtagsFor(database, riff.id),
    // The displayed counts include the author's own reaction; only ranking
    // leaves it out. Hiding your own tap from you would look like a bug.
    reactions: reactionCounts(database, riff.id),
    viewerReaction: viewerId === undefined ? null : viewerReaction(database, riff.id, viewerId),
    replyCount: counts.replies,
    quoteCount: counts.quotes,
    // A quoted riff that has since been deleted still renders, as a tombstone:
    // dropping it would erase the quoter's own commentary along with it.
    quoted: riff.quotedId === null ? null : getRiff(database, riff.quotedId),
  };
}
