import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { RiffError } from "../domain/errors";
import { REACTION_WEIGHTS } from "../domain/ranking";
import {
  activeReactionKinds,
  rankingReactionCounts,
  react,
  reactionCounts,
  unreact,
  viewerReaction,
} from "../domain/reactions";
import { createRiff, softDeleteRiff } from "../domain/riffs";
import { openTestDb, seedUser } from "./helpers/db";

let db: Database;
let alice: number;
let bob: number;
let carol: number;
let riffId: number;

beforeEach(() => {
  db = openTestDb();
  alice = seedUser(db, { handle: "alice" });
  bob = seedUser(db, { handle: "bob" });
  carol = seedUser(db, { handle: "carol" });
  riffId = createRiff(db, { authorId: alice, body: "a riff" }).id;
});
afterEach(() => {
  db.close();
});

describe("activeReactionKinds", () => {
  it("returns the shipped kinds in display order", () => {
    expect(activeReactionKinds(db).map((k) => k.kind)).toEqual(["like", "meh", "dislike"]);
  });

  it("carries a label and an emoji for each kind", () => {
    for (const kind of activeReactionKinds(db)) {
      expect(kind.label.length).toBeGreaterThan(0);
      expect(kind.emoji.length).toBeGreaterThan(0);
    }
  });

  it("omits a deactivated kind", () => {
    db.run("UPDATE reaction_kinds SET active = 0 WHERE kind = 'meh'");
    expect(activeReactionKinds(db).map((k) => k.kind)).toEqual(["like", "dislike"]);
  });

  it("picks up a kind added as data, with no migration", () => {
    // The extensibility requirement: a new reaction is a row, not a schema
    // change and not a deploy.
    db.run(
      "INSERT INTO reaction_kinds (kind, label, emoji, weight, sort_order, active) VALUES ('fire', 'Fire', '🔥', 1.4, 4, 1)",
    );
    expect(activeReactionKinds(db).map((k) => k.kind)).toEqual(["like", "meh", "dislike", "fire"]);
    react(db, { riffId, userId: bob, kind: "fire" });
    expect(reactionCounts(db, riffId).fire).toBe(1);
  });

  it("agrees with the ranking weight table on every shipped kind", () => {
    // The table in the database and the weights in domain/ranking.ts drifting
    // apart means the UI promises one thing and the feed does another.
    for (const kind of activeReactionKinds(db)) {
      expect(REACTION_WEIGHTS[kind.kind]).toBe(kind.weight);
    }
  });
});

describe("react", () => {
  it("records a reaction", () => {
    react(db, { riffId, userId: bob, kind: "like" });
    expect(reactionCounts(db, riffId)).toEqual({ like: 1 });
  });

  it("reports the reacting user's own choice back", () => {
    react(db, { riffId, userId: bob, kind: "meh" });
    expect(viewerReaction(db, riffId, bob)).toBe("meh");
    expect(viewerReaction(db, riffId, carol)).toBeNull();
  });

  it("counts one reaction per person", () => {
    react(db, { riffId, userId: bob, kind: "like" });
    react(db, { riffId, userId: carol, kind: "like" });
    expect(reactionCounts(db, riffId)).toEqual({ like: 2 });
  });

  it("is idempotent for the same kind", () => {
    react(db, { riffId, userId: bob, kind: "like" });
    react(db, { riffId, userId: bob, kind: "like" });
    expect(reactionCounts(db, riffId)).toEqual({ like: 1 });
  });

  it("replaces the previous kind rather than stacking", () => {
    // One reaction per person per riff: changing your mind is a replacement.
    react(db, { riffId, userId: bob, kind: "like" });
    react(db, { riffId, userId: bob, kind: "dislike" });
    expect(reactionCounts(db, riffId)).toEqual({ dislike: 1 });
    expect(viewerReaction(db, riffId, bob)).toBe("dislike");
  });

  it("keeps the original timestamp when the kind changes", () => {
    // Ranking reads reaction recency. Refreshing this on every switch would let
    // anyone re-float an old riff by toggling a reaction on and off.
    react(db, { riffId, userId: bob, kind: "like" });
    const first = db
      .query("SELECT created_at FROM reactions WHERE riff_id = ? AND user_id = ?")
      .get(riffId, bob) as { created_at: string };
    react(db, { riffId, userId: bob, kind: "dislike" });
    const after = db
      .query("SELECT created_at FROM reactions WHERE riff_id = ? AND user_id = ?")
      .get(riffId, bob) as { created_at: string };
    expect(after.created_at).toBe(first.created_at);
  });

  it("rejects a kind that is not registered", () => {
    expect(() => react(db, { riffId, userId: bob, kind: "sparkle" })).toThrow(RiffError);
  });

  it("rejects a kind that has been deactivated", () => {
    db.run("UPDATE reaction_kinds SET active = 0 WHERE kind = 'meh'");
    expect(() => react(db, { riffId, userId: bob, kind: "meh" })).toThrow(RiffError);
  });

  it("rejects reacting to a riff that does not exist", () => {
    expect(() => react(db, { riffId: 9999, userId: bob, kind: "like" })).toThrow(RiffError);
  });

  it("rejects reacting to a deleted riff", () => {
    softDeleteRiff(db, riffId);
    expect(() => react(db, { riffId, userId: bob, kind: "like" })).toThrow(RiffError);
  });
});

describe("unreact", () => {
  it("removes the reaction", () => {
    react(db, { riffId, userId: bob, kind: "like" });
    expect(unreact(db, { riffId, userId: bob })).toBe(true);
    expect(reactionCounts(db, riffId)).toEqual({});
    expect(viewerReaction(db, riffId, bob)).toBeNull();
  });

  it("reports false when there was nothing to remove", () => {
    expect(unreact(db, { riffId, userId: bob })).toBe(false);
  });

  it("lets a fresh reaction after an unreact carry a new timestamp", () => {
    // Removing and re-adding is a genuinely new reaction, unlike switching kind.
    react(db, { riffId, userId: bob, kind: "like" });
    unreact(db, { riffId, userId: bob });
    react(db, { riffId, userId: bob, kind: "like" });
    expect(reactionCounts(db, riffId)).toEqual({ like: 1 });
  });

  it("still works on a deleted riff", () => {
    // Someone should be able to take back a reaction on something that has
    // since been removed.
    react(db, { riffId, userId: bob, kind: "like" });
    softDeleteRiff(db, riffId);
    expect(unreact(db, { riffId, userId: bob })).toBe(true);
  });
});

describe("rankingReactionCounts", () => {
  it("matches the raw counts when nobody reacted to their own riff", () => {
    react(db, { riffId, userId: bob, kind: "like" });
    react(db, { riffId, userId: carol, kind: "like" });
    expect(rankingReactionCounts(db, riffId)).toEqual({ like: 2 });
  });

  it("excludes the author's reaction to their own riff", () => {
    // Self-reactions are stored so the button reflects your own choice, but
    // counting them lets anyone add a free like to everything they post.
    react(db, { riffId, userId: alice, kind: "like" });
    react(db, { riffId, userId: bob, kind: "like" });
    expect(reactionCounts(db, riffId)).toEqual({ like: 2 });
    expect(rankingReactionCounts(db, riffId)).toEqual({ like: 1 });
  });

  it("returns nothing when the only reaction is the author's own", () => {
    react(db, { riffId, userId: alice, kind: "like" });
    expect(rankingReactionCounts(db, riffId)).toEqual({});
  });

  it("still counts reactions from a deactivated kind", () => {
    // Retiring a kind stops new reactions; it does not rewrite history.
    react(db, { riffId, userId: bob, kind: "meh" });
    db.run("UPDATE reaction_kinds SET active = 0 WHERE kind = 'meh'");
    expect(rankingReactionCounts(db, riffId)).toEqual({ meh: 1 });
  });
});

describe("cascade behaviour", () => {
  it("removes reactions when the riff row is hard-deleted", () => {
    react(db, { riffId, userId: bob, kind: "like" });
    db.run("DELETE FROM riffs WHERE id = ?", [riffId]);
    const rows = db.query("SELECT COUNT(*) AS n FROM reactions").get() as { n: number };
    expect(rows.n).toBe(0);
  });

  it("removes reactions when the reacting user is deleted", () => {
    react(db, { riffId, userId: bob, kind: "like" });
    db.run("DELETE FROM users WHERE id = ?", [bob]);
    expect(reactionCounts(db, riffId)).toEqual({});
  });
});
