import type { Database } from "bun:sqlite";

import { RiffError } from "./errors";
import { extractHashtags } from "./hashtags";
import { MAX_RIFF_LENGTH } from "./limits";

export interface Riff {
  id: number;
  authorId: number;
  authorHandle: string;
  authorDisplayName: string;
  body: string;
  parentId: number | null;
  quotedId: number | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
}

export interface CreateRiffInput {
  authorId: number;
  body: string;
  parentId?: number | null;
  quotedId?: number | null;
}

interface RiffRow {
  id: number;
  author_id: number;
  author_handle: string;
  author_display_name: string;
  body: string;
  parent_id: number | null;
  quoted_id: number | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
}

const SELECT_RIFF = `
  SELECT r.id, r.author_id, u.handle AS author_handle, u.display_name AS author_display_name,
         r.body, r.parent_id, r.quoted_id, r.created_at, r.edited_at, r.deleted_at
  FROM riffs r
  JOIN users u ON u.id = r.author_id
`;

/**
 * A deleted riff still has to render: replies hang off it and the thread would
 * otherwise break. What it must never do is leak the body, so the tombstone is
 * built here rather than left to each caller to remember.
 */
function toRiff(row: RiffRow): Riff {
  const deletedAt = row.deleted_at;
  return {
    id: row.id,
    authorId: row.author_id,
    authorHandle: row.author_handle,
    authorDisplayName: row.author_display_name,
    body: deletedAt === null ? row.body : "",
    parentId: row.parent_id,
    quotedId: row.quoted_id,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    deletedAt,
  };
}

/**
 * Code-point length. `"🎸".length` is 2 in JavaScript, so a UTF-16 count would
 * cut a riff of emoji off at half the visible characters.
 */
function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

function normaliseBody(raw: string): string {
  const body = raw.trim();
  if (body === "") throw new RiffError("empty-body", "A riff needs something in it.");
  if (codePointLength(body) > MAX_RIFF_LENGTH) {
    throw new RiffError("body-too-long", `A riff is at most ${MAX_RIFF_LENGTH} characters.`);
  }
  return body;
}

/** Loads a riff that must exist and must not be deleted, for use as a target. */
function requireLiveRiff(database: Database, id: number, what: string): void {
  // bun:sqlite returns null for no row, not undefined - unlike better-sqlite3,
  // whose types most SQLite-in-TypeScript code is written against.
  const row = database.query("SELECT deleted_at FROM riffs WHERE id = ?").get(id) as {
    deleted_at: string | null;
  } | null;
  if (row === null) throw new RiffError("not-found", `That ${what} no longer exists.`);
  if (row.deleted_at !== null) throw new RiffError("deleted", `That ${what} has been deleted.`);
}

/** Finds or creates the tag rows and links them to the riff. */
function linkHashtags(database: Database, riffId: number, body: string): void {
  const tags = extractHashtags(body);
  if (tags.length === 0) return;
  const now = new Date().toISOString();
  for (const [position, tag] of tags.entries()) {
    // INSERT OR IGNORE then SELECT rather than RETURNING: with OR IGNORE the
    // RETURNING clause yields no row when the tag already exists, which is the
    // common case.
    database.run("INSERT OR IGNORE INTO hashtags (tag, created_at) VALUES (?, ?)", [tag, now]);
    const row = database.query("SELECT id FROM hashtags WHERE tag = ?").get(tag) as { id: number };
    // `position` is this riff's own ordering. Without it, reads fall back to
    // the hashtags table's id, which is the order tags were coined site-wide.
    database.run(
      "INSERT OR IGNORE INTO riff_hashtags (riff_id, hashtag_id, position) VALUES (?, ?, ?)",
      [riffId, row.id, position],
    );
  }
}

export function createRiff(database: Database, input: CreateRiffInput): Riff {
  const body = normaliseBody(input.body);
  const parentId = input.parentId ?? null;
  const quotedId = input.quotedId ?? null;

  if (parentId !== null) requireLiveRiff(database, parentId, "riff");
  if (quotedId !== null) requireLiveRiff(database, quotedId, "riff");

  // One transaction so a riff never exists without its hashtag links; a partial
  // write would leave it missing from the tag feeds with no way to notice.
  const id = database.transaction(() => {
    const row = database
      .query(
        `INSERT INTO riffs (author_id, body, parent_id, quoted_id, created_at)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(input.authorId, body, parentId, quotedId, new Date().toISOString()) as { id: number };
    linkHashtags(database, row.id, body);
    return row.id;
  })();

  const created = getRiff(database, id);
  if (created === null) throw new RiffError("not-found", "The riff could not be read back.");
  return created;
}

export function getRiff(database: Database, id: number): Riff | null {
  const row = database.query(`${SELECT_RIFF} WHERE r.id = ?`).get(id) as RiffRow | null;
  return row === null ? null : toRiff(row);
}

export function listReplies(database: Database, parentId: number): Riff[] {
  const rows = database
    .query(`${SELECT_RIFF} WHERE r.parent_id = ? ORDER BY r.created_at ASC, r.id ASC`)
    .all(parentId) as RiffRow[];
  return rows.map(toRiff);
}

export function hashtagsFor(database: Database, riffId: number): string[] {
  const rows = database
    .query(
      `SELECT h.tag FROM riff_hashtags rh
       JOIN hashtags h ON h.id = rh.hashtag_id
       WHERE rh.riff_id = ? ORDER BY rh.position, rh.hashtag_id`,
    )
    .all(riffId) as { tag: string }[];
  return rows.map((r) => r.tag);
}

/**
 * Marks a riff deleted. Returns false when there was nothing to delete.
 *
 * Deleting also unlinks the hashtags, so the riff drops out of every tag feed
 * immediately rather than staying as a blank tombstone in #rust forever.
 */
export function softDeleteRiff(database: Database, id: number): boolean {
  return database.transaction(() => {
    // `AND deleted_at IS NULL` makes this idempotent and preserves the first
    // deletion time, so re-deleting cannot rewrite the moderation record.
    const result = database.run(
      "UPDATE riffs SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
      [new Date().toISOString(), id],
    );
    if (result.changes === 0) {
      // Already-deleted counts as success: moderation is idempotent.
      return database.query("SELECT 1 AS ok FROM riffs WHERE id = ?").get(id) !== null;
    }
    database.run("DELETE FROM riff_hashtags WHERE riff_id = ?", [id]);
    return true;
  })();
}

export function editRiff(database: Database, id: number, rawBody: string): Riff {
  const body = normaliseBody(rawBody);
  requireLiveRiff(database, id, "riff");

  database.transaction(() => {
    // created_at is untouched: an edit must not re-float a riff to the top of
    // the feed, which would make editing a ranking exploit.
    database.run("UPDATE riffs SET body = ?, edited_at = ? WHERE id = ?", [
      body,
      new Date().toISOString(),
      id,
    ]);
    // Links are rebuilt rather than added to, so a tag removed by the edit also
    // leaves the tag feed.
    database.run("DELETE FROM riff_hashtags WHERE riff_id = ?", [id]);
    linkHashtags(database, id, body);
  })();

  const updated = getRiff(database, id);
  if (updated === null) throw new RiffError("not-found", "That riff no longer exists.");
  return updated;
}
