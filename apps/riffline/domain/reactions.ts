import type { Database } from "bun:sqlite";

import { RiffError } from "./errors";

export interface ReactionKind {
  kind: string;
  label: string;
  emoji: string;
  weight: number;
}

export interface ReactInput {
  riffId: number;
  userId: number;
  kind: string;
}

/**
 * Kinds a person may pick right now.
 *
 * Reaction kinds are rows, so adding "fire" is an INSERT: no migration, no
 * deploy. Retiring one flips `active` to 0, which stops new reactions without
 * rewriting the ones already cast.
 */
export function activeReactionKinds(database: Database): ReactionKind[] {
  return database
    .query(
      "SELECT kind, label, emoji, weight FROM reaction_kinds WHERE active = 1 ORDER BY sort_order, kind",
    )
    .all() as ReactionKind[];
}

function requireActiveKind(database: Database, kind: string): void {
  const row = database.query("SELECT active FROM reaction_kinds WHERE kind = ?").get(kind) as {
    active: number;
  } | null;
  if (row === null) throw new RiffError("invalid", `There is no "${kind}" reaction.`);
  if (row.active !== 1) throw new RiffError("invalid", `The "${kind}" reaction has been retired.`);
}

export function react(database: Database, input: ReactInput): void {
  requireActiveKind(database, input.kind);

  const riff = database.query("SELECT deleted_at FROM riffs WHERE id = ?").get(input.riffId) as {
    deleted_at: string | null;
  } | null;
  if (riff === null) throw new RiffError("not-found", "That riff no longer exists.");
  if (riff.deleted_at !== null) throw new RiffError("deleted", "That riff has been deleted.");

  // ON CONFLICT on the (riff_id, user_id) unique index: one reaction per person
  // per riff, so changing your mind replaces rather than stacks. created_at is
  // deliberately left out of the UPDATE - see the timestamp note below.
  database.run(
    `INSERT INTO reactions (riff_id, user_id, kind, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (riff_id, user_id) DO UPDATE SET kind = excluded.kind`,
    [input.riffId, input.userId, input.kind, new Date().toISOString()],
  );
}

/**
 * Removes a person's reaction. Returns false when there was nothing to remove.
 *
 * Deliberately allowed on a deleted riff: taking back a reaction to something
 * that has since been removed is reasonable, and refusing would strand it.
 */
export function unreact(database: Database, input: { riffId: number; userId: number }): boolean {
  const result = database.run("DELETE FROM reactions WHERE riff_id = ? AND user_id = ?", [
    input.riffId,
    input.userId,
  ]);
  return result.changes > 0;
}

export function viewerReaction(database: Database, riffId: number, userId: number): string | null {
  const row = database
    .query("SELECT kind FROM reactions WHERE riff_id = ? AND user_id = ?")
    .get(riffId, userId) as { kind: string } | null;
  return row === null ? null : row.kind;
}

function tally(rows: { kind: string; n: number }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.kind] = row.n;
  return counts;
}

/** Every reaction on the riff, including the author's own. This is what the UI shows. */
export function reactionCounts(database: Database, riffId: number): Record<string, number> {
  return tally(
    database
      .query("SELECT kind, COUNT(*) AS n FROM reactions WHERE riff_id = ? GROUP BY kind")
      .all(riffId) as { kind: string; n: number }[],
  );
}

/**
 * Counts the ranking uses, with the author's own reaction removed.
 *
 * Self-reactions are stored so the button reflects your own choice, but
 * counting them would hand every author a free like on everything they post.
 */
export function rankingReactionCounts(database: Database, riffId: number): Record<string, number> {
  return tally(
    database
      .query(
        `SELECT rx.kind, COUNT(*) AS n
         FROM reactions rx
         JOIN riffs r ON r.id = rx.riff_id
         WHERE rx.riff_id = ? AND rx.user_id <> r.author_id
         GROUP BY rx.kind`,
      )
      .all(riffId) as { kind: string; n: number }[],
  );
}
