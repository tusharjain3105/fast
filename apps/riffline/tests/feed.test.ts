import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { createCache, MemoryAdapter } from "@fast/cache";

import { CANDIDATE_POOL_SIZE, loadCandidates, loadFeed } from "../domain/feed";
import { followHashtag, followUser } from "../domain/follows";
import { react } from "../domain/reactions";
import { createRiff, softDeleteRiff } from "../domain/riffs";
import { openTestDb, seedUser } from "./helpers/db";

let db: Database;
let alice: number;
let bob: number;
let carol: number;

beforeEach(() => {
  db = openTestDb();
  alice = seedUser(db, { handle: "alice" });
  bob = seedUser(db, { handle: "bob" });
  carol = seedUser(db, { handle: "carol" });
});
afterEach(() => {
  db.close();
});

const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);

describe("loadCandidates - discover", () => {
  it("returns every live top-level riff", () => {
    const a = createRiff(db, { authorId: alice, body: "one" });
    const b = createRiff(db, { authorId: bob, body: "two" });
    expect(ids(loadCandidates(db, { scope: "discover" }))).toEqual([a.id, b.id]);
  });

  it("excludes deleted riffs", () => {
    const a = createRiff(db, { authorId: alice, body: "one" });
    const b = createRiff(db, { authorId: bob, body: "two" });
    softDeleteRiff(db, b.id);
    expect(ids(loadCandidates(db, { scope: "discover" }))).toEqual([a.id]);
  });

  it("excludes replies, which belong to their thread rather than the feed", () => {
    const root = createRiff(db, { authorId: alice, body: "root" });
    createRiff(db, { authorId: bob, body: "reply", parentId: root.id });
    expect(ids(loadCandidates(db, { scope: "discover" }))).toEqual([root.id]);
  });

  it("includes a quote, which stands on its own", () => {
    const original = createRiff(db, { authorId: alice, body: "original" });
    const quote = createRiff(db, { authorId: bob, body: "look", quotedId: original.id });
    expect(ids(loadCandidates(db, { scope: "discover" }))).toEqual([original.id, quote.id]);
  });

  it("caps the pool at the configured size, newest first", () => {
    // Scoring the whole table would get slower every day. The pool is bounded
    // by recency, which costs nothing: a riff that far back has decayed to
    // effectively zero anyway.
    for (let i = 0; i < CANDIDATE_POOL_SIZE + 10; i++) {
      createRiff(db, { authorId: alice, body: `riff ${i}` });
    }
    const pool = loadCandidates(db, { scope: "discover" });
    expect(pool).toHaveLength(CANDIDATE_POOL_SIZE);
    expect(Math.min(...pool.map((c) => c.id))).toBeGreaterThan(10);
  });
});

describe("loadCandidates - counts", () => {
  it("counts reactions by kind", () => {
    const riff = createRiff(db, { authorId: alice, body: "one" });
    react(db, { riffId: riff.id, userId: bob, kind: "like" });
    react(db, { riffId: riff.id, userId: carol, kind: "dislike" });
    expect(loadCandidates(db, { scope: "discover" })[0]?.reactions).toEqual({
      like: 1,
      dislike: 1,
    });
  });

  it("leaves the author's own reaction out of the ranking counts", () => {
    const riff = createRiff(db, { authorId: alice, body: "one" });
    react(db, { riffId: riff.id, userId: alice, kind: "like" });
    expect(loadCandidates(db, { scope: "discover" })[0]?.reactions).toEqual({});
  });

  it("counts replies and quotes separately", () => {
    const riff = createRiff(db, { authorId: alice, body: "one" });
    createRiff(db, { authorId: bob, body: "r1", parentId: riff.id });
    createRiff(db, { authorId: carol, body: "r2", parentId: riff.id });
    createRiff(db, { authorId: bob, body: "q1", quotedId: riff.id });
    const candidate = loadCandidates(db, { scope: "discover" }).find((c) => c.id === riff.id);
    expect(candidate?.replies).toBe(2);
    expect(candidate?.quotes).toBe(1);
  });

  it("does not count a deleted reply", () => {
    const riff = createRiff(db, { authorId: alice, body: "one" });
    const reply = createRiff(db, { authorId: bob, body: "r1", parentId: riff.id });
    softDeleteRiff(db, reply.id);
    const candidate = loadCandidates(db, { scope: "discover" }).find((c) => c.id === riff.id);
    expect(candidate?.replies).toBe(0);
  });

  it("parses created_at into epoch milliseconds", () => {
    const riff = createRiff(db, { authorId: alice, body: "one" });
    const candidate = loadCandidates(db, { scope: "discover" })[0];
    expect(candidate?.createdAt).toBe(Date.parse(riff.createdAt));
  });
});

describe("loadCandidates - home", () => {
  it("includes riffs from people the viewer follows", () => {
    const mine = createRiff(db, { authorId: alice, body: "mine" });
    const theirs = createRiff(db, { authorId: bob, body: "theirs" });
    followUser(db, alice, bob);
    expect(ids(loadCandidates(db, { scope: "home", viewerId: alice }))).toEqual([
      mine.id,
      theirs.id,
    ]);
  });

  it("includes the viewer's own riffs even with no follows", () => {
    const mine = createRiff(db, { authorId: alice, body: "mine" });
    createRiff(db, { authorId: bob, body: "theirs" });
    expect(ids(loadCandidates(db, { scope: "home", viewerId: alice }))).toEqual([mine.id]);
  });

  it("includes riffs carrying a hashtag the viewer follows", () => {
    const tagged = createRiff(db, { authorId: bob, body: "about #rust" });
    createRiff(db, { authorId: bob, body: "unrelated" });
    followHashtag(db, alice, "rust");
    expect(ids(loadCandidates(db, { scope: "home", viewerId: alice }))).toEqual([tagged.id]);
  });

  it("lists a riff once when it matches both a followed person and a followed tag", () => {
    // The union is a JOIN away from returning duplicates, which would render
    // the same riff twice in the feed.
    const riff = createRiff(db, { authorId: bob, body: "about #rust" });
    followUser(db, alice, bob);
    followHashtag(db, alice, "rust");
    expect(ids(loadCandidates(db, { scope: "home", viewerId: alice }))).toEqual([riff.id]);
  });

  it("lists a riff once when it carries two followed tags", () => {
    const riff = createRiff(db, { authorId: bob, body: "#rust and #bun" });
    followHashtag(db, alice, "rust");
    followHashtag(db, alice, "bun");
    expect(ids(loadCandidates(db, { scope: "home", viewerId: alice }))).toEqual([riff.id]);
  });

  it("excludes riffs from someone the viewer does not follow", () => {
    createRiff(db, { authorId: carol, body: "stranger" });
    followUser(db, alice, bob);
    expect(loadCandidates(db, { scope: "home", viewerId: alice })).toEqual([]);
  });

  it("stops including someone's riffs after an unfollow", () => {
    createRiff(db, { authorId: bob, body: "theirs" });
    followUser(db, alice, bob);
    expect(loadCandidates(db, { scope: "home", viewerId: alice })).toHaveLength(1);
    db.run("DELETE FROM follows WHERE follower_id = ? AND followee_id = ?", [alice, bob]);
    expect(loadCandidates(db, { scope: "home", viewerId: alice })).toEqual([]);
  });

  it("falls back to discover for a signed-out visitor", () => {
    // A logged-out reader has no follow graph, so a personalised home feed
    // would be permanently empty.
    const a = createRiff(db, { authorId: alice, body: "one" });
    const b = createRiff(db, { authorId: bob, body: "two" });
    expect(ids(loadCandidates(db, { scope: "home" }))).toEqual([a.id, b.id]);
  });
});

describe("loadCandidates - tag and author scopes", () => {
  it("returns only riffs carrying the tag", () => {
    const tagged = createRiff(db, { authorId: alice, body: "about #rust" });
    createRiff(db, { authorId: bob, body: "about #zig" });
    expect(ids(loadCandidates(db, { scope: "tag", tag: "rust" }))).toEqual([tagged.id]);
  });

  it("matches a tag case-insensitively", () => {
    const tagged = createRiff(db, { authorId: alice, body: "about #Rust" });
    expect(ids(loadCandidates(db, { scope: "tag", tag: "RUST" }))).toEqual([tagged.id]);
  });

  it("returns nothing for a tag nobody has used", () => {
    expect(loadCandidates(db, { scope: "tag", tag: "neverseen" })).toEqual([]);
  });

  it("returns only that author's riffs", () => {
    const mine = createRiff(db, { authorId: alice, body: "mine" });
    createRiff(db, { authorId: bob, body: "theirs" });
    expect(ids(loadCandidates(db, { scope: "author", authorId: alice }))).toEqual([mine.id]);
  });
});

describe("loadFeed", () => {
  function makeCache() {
    return createCache({ adapter: new MemoryAdapter() });
  }

  it("returns hydrated riffs, not bare ids", async () => {
    createRiff(db, { authorId: alice, body: "hello" });
    const page = await loadFeed(db, makeCache(), { scope: "discover", limit: 10 });
    expect(page[0]?.body).toBe("hello");
    expect(page[0]?.authorHandle).toBe("alice");
  });

  it("carries reaction counts and the viewer's own reaction", async () => {
    const riff = createRiff(db, { authorId: alice, body: "hello" });
    react(db, { riffId: riff.id, userId: bob, kind: "like" });
    const page = await loadFeed(db, makeCache(), {
      scope: "discover",
      limit: 10,
      viewerId: bob,
    });
    expect(page[0]?.reactions).toEqual({ like: 1 });
    expect(page[0]?.viewerReaction).toBe("like");
  });

  it("reports no viewer reaction for a signed-out reader", async () => {
    const riff = createRiff(db, { authorId: alice, body: "hello" });
    react(db, { riffId: riff.id, userId: bob, kind: "like" });
    const page = await loadFeed(db, makeCache(), { scope: "discover", limit: 10 });
    expect(page[0]?.viewerReaction).toBeNull();
  });

  it("carries the riff's hashtags", async () => {
    createRiff(db, { authorId: alice, body: "about #rust and #bun" });
    const page = await loadFeed(db, makeCache(), { scope: "discover", limit: 10 });
    expect(page[0]?.hashtags).toEqual(["rust", "bun"]);
  });

  it("embeds the quoted riff", async () => {
    const original = createRiff(db, { authorId: alice, body: "original" });
    createRiff(db, { authorId: bob, body: "look", quotedId: original.id });
    const page = await loadFeed(db, makeCache(), { scope: "discover", limit: 10 });
    const quote = page.find((r) => r.quotedId === original.id);
    expect(quote?.quoted?.body).toBe("original");
    expect(quote?.quoted?.authorHandle).toBe("alice");
  });

  it("renders a quote of a deleted riff as a tombstone rather than dropping it", async () => {
    // The quoter's own commentary is still theirs. Removing the quote because
    // the original went away would delete someone else's writing.
    const original = createRiff(db, { authorId: alice, body: "original" });
    createRiff(db, { authorId: bob, body: "look", quotedId: original.id });
    softDeleteRiff(db, original.id);
    const page = await loadFeed(db, makeCache(), { scope: "discover", limit: 10 });
    const quote = page.find((r) => r.quotedId === original.id);
    expect(quote).toBeDefined();
    expect(quote?.quoted?.deletedAt).not.toBeNull();
    expect(quote?.quoted?.body).toBe("");
  });

  it("serves the second call from cache", async () => {
    const cache = makeCache();
    createRiff(db, { authorId: alice, body: "one" });
    await loadFeed(db, cache, { scope: "discover", limit: 10 });
    createRiff(db, { authorId: alice, body: "two" });
    // Within the TTL the page is stable; a new riff appears after a bump.
    expect(await loadFeed(db, cache, { scope: "discover", limit: 10 })).toHaveLength(1);
  });

  it("shows a new riff once the feed tag is bumped", async () => {
    const cache = makeCache();
    createRiff(db, { authorId: alice, body: "one" });
    await loadFeed(db, cache, { scope: "discover", limit: 10 });
    createRiff(db, { authorId: alice, body: "two" });
    await cache.bump("feed");
    expect(await loadFeed(db, cache, { scope: "discover", limit: 10 })).toHaveLength(2);
  });

  it("does not serve one viewer's personalised feed to another", async () => {
    // The cache key has to carry the viewer, or signing in shows you the
    // previous visitor's home feed.
    const cache = makeCache();
    createRiff(db, { authorId: bob, body: "bob's riff" });
    followUser(db, alice, bob);
    expect(await loadFeed(db, cache, { scope: "home", viewerId: alice, limit: 10 })).toHaveLength(
      1,
    );
    expect(await loadFeed(db, cache, { scope: "home", viewerId: carol, limit: 10 })).toEqual([]);
  });

  it("does not serve a tag feed under another tag's key", async () => {
    const cache = makeCache();
    createRiff(db, { authorId: alice, body: "about #rust" });
    expect(await loadFeed(db, cache, { scope: "tag", tag: "rust", limit: 10 })).toHaveLength(1);
    expect(await loadFeed(db, cache, { scope: "tag", tag: "zig", limit: 10 })).toEqual([]);
  });
});
