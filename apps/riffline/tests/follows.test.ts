import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { RiffError } from "../domain/errors";
import {
  followCounts,
  followedHashtags,
  followHashtag,
  followingUserIds,
  followUser,
  isFollowing,
  unfollowHashtag,
  unfollowUser,
} from "../domain/follows";
import { createRiff } from "../domain/riffs";
import { openTestDb, seedUser } from "./helpers/db";

let db: Database;
let alice: number;
let bob: number;

beforeEach(() => {
  db = openTestDb();
  alice = seedUser(db, { handle: "alice" });
  bob = seedUser(db, { handle: "bob" });
});
afterEach(() => {
  db.close();
});

describe("followUser", () => {
  it("records the follow", () => {
    expect(followUser(db, alice, bob)).toBe(true);
    expect(isFollowing(db, alice, bob)).toBe(true);
    expect(followingUserIds(db, alice)).toEqual([bob]);
  });

  it("is one-directional", () => {
    followUser(db, alice, bob);
    expect(isFollowing(db, bob, alice)).toBe(false);
  });

  it("is idempotent and reports false the second time", () => {
    expect(followUser(db, alice, bob)).toBe(true);
    expect(followUser(db, alice, bob)).toBe(false);
    expect(followingUserIds(db, alice)).toEqual([bob]);
  });

  it("refuses a self-follow", () => {
    // Following yourself double-counts your own riffs in your own feed.
    expect(() => followUser(db, alice, alice)).toThrow(RiffError);
  });

  it("refuses to follow someone who does not exist", () => {
    expect(() => followUser(db, alice, 9999)).toThrow(RiffError);
  });
});

describe("unfollowUser", () => {
  it("removes the follow", () => {
    followUser(db, alice, bob);
    expect(unfollowUser(db, alice, bob)).toBe(true);
    expect(isFollowing(db, alice, bob)).toBe(false);
  });

  it("reports false when there was no follow", () => {
    expect(unfollowUser(db, alice, bob)).toBe(false);
  });
});

describe("followCounts", () => {
  it("counts followers and following separately", () => {
    const carol = seedUser(db, { handle: "carol" });
    followUser(db, alice, bob);
    followUser(db, carol, bob);
    followUser(db, bob, alice);
    expect(followCounts(db, bob)).toEqual({ followers: 2, following: 1 });
  });

  it("reports zeroes for someone with no relationships", () => {
    expect(followCounts(db, alice)).toEqual({ followers: 0, following: 0 });
  });

  it("drops follows when a user is deleted", () => {
    followUser(db, alice, bob);
    db.run("DELETE FROM users WHERE id = ?", [alice]);
    expect(followCounts(db, bob)).toEqual({ followers: 0, following: 0 });
  });
});

describe("followHashtag", () => {
  it("records the follow and creates the tag if it is new", () => {
    expect(followHashtag(db, alice, "rust")).toBe(true);
    expect(followedHashtags(db, alice)).toEqual(["rust"]);
  });

  it("accepts a tag written with its hash", () => {
    followHashtag(db, alice, "#rust");
    expect(followedHashtags(db, alice)).toEqual(["rust"]);
  });

  it("normalises case, so #Rust and #rust are one topic", () => {
    followHashtag(db, alice, "#Rust");
    expect(followHashtag(db, alice, "rust")).toBe(false);
    expect(followedHashtags(db, alice)).toEqual(["rust"]);
  });

  it("reuses the tag row a riff already created", () => {
    createRiff(db, { authorId: bob, body: "about #rust" });
    followHashtag(db, alice, "rust");
    const rows = db.query("SELECT COUNT(*) AS n FROM hashtags WHERE tag = 'rust'").get() as {
      n: number;
    };
    expect(rows.n).toBe(1);
  });

  it("refuses a tag that is not a valid hashtag", () => {
    // The follow form is a free-text field; '#' and '#123' must not mint rows.
    expect(() => followHashtag(db, alice, "#")).toThrow(RiffError);
    expect(() => followHashtag(db, alice, "123")).toThrow(RiffError);
    expect(() => followHashtag(db, alice, "  ")).toThrow(RiffError);
  });

  it("refuses a tag containing a space", () => {
    expect(() => followHashtag(db, alice, "two words")).toThrow(RiffError);
  });

  it("returns followed tags in alphabetical order", () => {
    followHashtag(db, alice, "zig");
    followHashtag(db, alice, "bun");
    followHashtag(db, alice, "rust");
    expect(followedHashtags(db, alice)).toEqual(["bun", "rust", "zig"]);
  });
});

describe("unfollowHashtag", () => {
  it("removes the follow but keeps the tag", () => {
    followHashtag(db, alice, "rust");
    expect(unfollowHashtag(db, alice, "rust")).toBe(true);
    expect(followedHashtags(db, alice)).toEqual([]);
    const rows = db.query("SELECT COUNT(*) AS n FROM hashtags WHERE tag = 'rust'").get() as {
      n: number;
    };
    expect(rows.n).toBe(1);
  });

  it("reports false for a tag that was never followed", () => {
    expect(unfollowHashtag(db, alice, "rust")).toBe(false);
  });

  it("reports false for a tag that does not exist at all", () => {
    expect(unfollowHashtag(db, alice, "neverseen")).toBe(false);
  });
});
