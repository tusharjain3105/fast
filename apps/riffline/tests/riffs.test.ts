import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { RiffError } from "../domain/errors";
import { MAX_RIFF_LENGTH } from "../domain/limits";
import {
  createRiff,
  editRiff,
  getRiff,
  hashtagsFor,
  listReplies,
  softDeleteRiff,
} from "../domain/riffs";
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

describe("createRiff", () => {
  it("stores a riff and returns it", () => {
    const riff = createRiff(db, { authorId: alice, body: "hello world" });
    expect(riff.id).toBeGreaterThan(0);
    expect(riff.body).toBe("hello world");
    expect(riff.authorId).toBe(alice);
    expect(riff.parentId).toBeNull();
    expect(riff.quotedId).toBeNull();
    expect(riff.deletedAt).toBeNull();
  });

  it("trims surrounding whitespace", () => {
    expect(createRiff(db, { authorId: alice, body: "  spaced  " }).body).toBe("spaced");
  });

  it("rejects an empty body", () => {
    expect(() => createRiff(db, { authorId: alice, body: "" })).toThrow(RiffError);
  });

  it("rejects a whitespace-only body", () => {
    expect(() => createRiff(db, { authorId: alice, body: "  \n\t " })).toThrow(RiffError);
  });

  it("rejects a body past the length limit", () => {
    const body = "a".repeat(MAX_RIFF_LENGTH + 1);
    expect(() => createRiff(db, { authorId: alice, body })).toThrow(RiffError);
  });

  it("accepts a body exactly at the limit", () => {
    const body = "a".repeat(MAX_RIFF_LENGTH);
    expect(createRiff(db, { authorId: alice, body }).body).toHaveLength(MAX_RIFF_LENGTH);
  });

  it("measures length in code points, not UTF-16 units", () => {
    // '🎸'.length is 2 in JavaScript. Counting units would let a riff of emoji
    // hit the cap at half the visible characters.
    const body = "🎸".repeat(MAX_RIFF_LENGTH);
    expect(createRiff(db, { authorId: alice, body }).body).toBe(body);
  });

  it("rejects an author that does not exist", () => {
    expect(() => createRiff(db, { authorId: 9999, body: "hi" })).toThrow();
  });

  describe("hashtags", () => {
    it("links the tags found in the body", () => {
      const riff = createRiff(db, { authorId: alice, body: "learning #rust and #bun" });
      expect(hashtagsFor(db, riff.id)).toEqual(["rust", "bun"]);
    });

    it("reuses an existing tag rather than creating a duplicate", () => {
      createRiff(db, { authorId: alice, body: "#rust" });
      createRiff(db, { authorId: bob, body: "#Rust again" });
      const rows = db.query("SELECT COUNT(*) AS n FROM hashtags WHERE tag = 'rust'").get() as {
        n: number;
      };
      expect(rows.n).toBe(1);
    });

    it("returns tags in the order they appear in the body", () => {
      // Ordering by the hashtags table's own id returns them in the order the
      // tags were first coined anywhere on the site, so a riff mentioning a
      // brand-new tag first would list it last. The riff's own order is what a
      // reader sees in the body.
      createRiff(db, { authorId: alice, body: "older tag #rust" });
      const riff = createRiff(db, { authorId: bob, body: "about #probing and #rust" });
      expect(hashtagsFor(db, riff.id)).toEqual(["probing", "rust"]);
    });

    it("keeps appearance order after an edit reorders the tags", () => {
      const riff = createRiff(db, { authorId: alice, body: "#alpha then #beta" });
      editRiff(db, riff.id, "#beta then #alpha");
      expect(hashtagsFor(db, riff.id)).toEqual(["beta", "alpha"]);
    });

    it("stores no tags for a riff that has none", () => {
      const riff = createRiff(db, { authorId: alice, body: "no tags here" });
      expect(hashtagsFor(db, riff.id)).toEqual([]);
    });
  });

  describe("replies", () => {
    it("records the parent", () => {
      const parent = createRiff(db, { authorId: alice, body: "original" });
      const reply = createRiff(db, { authorId: bob, body: "agreed", parentId: parent.id });
      expect(reply.parentId).toBe(parent.id);
    });

    it("rejects a reply to a riff that does not exist", () => {
      expect(() => createRiff(db, { authorId: bob, body: "hi", parentId: 4242 })).toThrow(
        RiffError,
      );
    });

    it("rejects a reply to a deleted riff", () => {
      const parent = createRiff(db, { authorId: alice, body: "original" });
      softDeleteRiff(db, parent.id);
      expect(() => createRiff(db, { authorId: bob, body: "hi", parentId: parent.id })).toThrow(
        RiffError,
      );
    });

    it("allows replying to a reply", () => {
      const root = createRiff(db, { authorId: alice, body: "root" });
      const first = createRiff(db, { authorId: bob, body: "one", parentId: root.id });
      const second = createRiff(db, { authorId: alice, body: "two", parentId: first.id });
      expect(second.parentId).toBe(first.id);
    });
  });

  describe("quotes", () => {
    it("records the quoted riff", () => {
      const original = createRiff(db, { authorId: alice, body: "original" });
      const quote = createRiff(db, { authorId: bob, body: "look at this", quotedId: original.id });
      expect(quote.quotedId).toBe(original.id);
    });

    it("rejects quoting a riff that does not exist", () => {
      expect(() => createRiff(db, { authorId: bob, body: "hi", quotedId: 4242 })).toThrow(
        RiffError,
      );
    });

    it("rejects quoting a deleted riff", () => {
      const original = createRiff(db, { authorId: alice, body: "original" });
      softDeleteRiff(db, original.id);
      expect(() => createRiff(db, { authorId: bob, body: "hi", quotedId: original.id })).toThrow(
        RiffError,
      );
    });

    it("allows a riff to be both a reply and a quote", () => {
      // Quoting a third party inside a thread is a normal thing to do, and the
      // two relationships are independent.
      const thread = createRiff(db, { authorId: alice, body: "thread" });
      const other = createRiff(db, { authorId: bob, body: "elsewhere" });
      const riff = createRiff(db, {
        authorId: alice,
        body: "as bob said",
        parentId: thread.id,
        quotedId: other.id,
      });
      expect(riff.parentId).toBe(thread.id);
      expect(riff.quotedId).toBe(other.id);
    });

    it("allows quoting a quote", () => {
      // The UI renders one level of quoted card and links deeper, so a chain is
      // fine; what it must not do is fail to store.
      const original = createRiff(db, { authorId: alice, body: "original" });
      const first = createRiff(db, { authorId: bob, body: "look", quotedId: original.id });
      const second = createRiff(db, { authorId: alice, body: "look again", quotedId: first.id });
      expect(second.quotedId).toBe(first.id);
    });
  });
});

describe("getRiff", () => {
  it("returns null for an id that does not exist", () => {
    expect(getRiff(db, 999)).toBeNull();
  });

  it("returns a soft-deleted riff with its tombstone, not null", () => {
    // Replies still hang off it, so the thread has to render something. What
    // the caller must not do is show the body.
    const riff = createRiff(db, { authorId: alice, body: "secret" });
    softDeleteRiff(db, riff.id);
    const found = getRiff(db, riff.id);
    expect(found).not.toBeNull();
    expect(found?.deletedAt).not.toBeNull();
    expect(found?.body).toBe("");
  });

  it("carries the author's handle", () => {
    const riff = createRiff(db, { authorId: alice, body: "hi" });
    expect(getRiff(db, riff.id)?.authorHandle).toBe("alice");
  });
});

describe("softDeleteRiff", () => {
  it("marks the riff deleted", () => {
    const riff = createRiff(db, { authorId: alice, body: "gone" });
    expect(softDeleteRiff(db, riff.id)).toBe(true);
    expect(getRiff(db, riff.id)?.deletedAt).not.toBeNull();
  });

  it("is idempotent and keeps the first deletion time", () => {
    const riff = createRiff(db, { authorId: alice, body: "gone" });
    softDeleteRiff(db, riff.id);
    const first = getRiff(db, riff.id)?.deletedAt;
    softDeleteRiff(db, riff.id);
    expect(getRiff(db, riff.id)?.deletedAt).toBe(first!);
  });

  it("reports false for an id that does not exist", () => {
    expect(softDeleteRiff(db, 999)).toBe(false);
  });

  it("leaves replies in place", () => {
    const parent = createRiff(db, { authorId: alice, body: "parent" });
    const reply = createRiff(db, { authorId: bob, body: "reply", parentId: parent.id });
    softDeleteRiff(db, parent.id);
    expect(getRiff(db, reply.id)?.deletedAt).toBeNull();
  });

  it("drops the riff's hashtag links so it leaves the tag feeds", () => {
    const riff = createRiff(db, { authorId: alice, body: "#rust rules" });
    softDeleteRiff(db, riff.id);
    expect(hashtagsFor(db, riff.id)).toEqual([]);
  });
});

describe("editRiff", () => {
  it("replaces the body and stamps edited_at", () => {
    const riff = createRiff(db, { authorId: alice, body: "first" });
    const edited = editRiff(db, riff.id, "second");
    expect(edited.body).toBe("second");
    expect(edited.editedAt).not.toBeNull();
  });

  it("leaves created_at alone", () => {
    // Editing must not re-float a riff to the top of the feed.
    const riff = createRiff(db, { authorId: alice, body: "first" });
    expect(editRiff(db, riff.id, "second").createdAt).toBe(riff.createdAt);
  });

  it("adds hashtags introduced by the edit", () => {
    const riff = createRiff(db, { authorId: alice, body: "plain" });
    editRiff(db, riff.id, "now with #rust");
    expect(hashtagsFor(db, riff.id)).toEqual(["rust"]);
  });

  it("removes hashtags the edit took out", () => {
    // Without this the riff stays in #rust forever, which is a quiet way to
    // spam a popular tag.
    const riff = createRiff(db, { authorId: alice, body: "about #rust" });
    editRiff(db, riff.id, "actually about #zig");
    expect(hashtagsFor(db, riff.id)).toEqual(["zig"]);
  });

  it("rejects an edit that empties the body", () => {
    const riff = createRiff(db, { authorId: alice, body: "first" });
    expect(() => editRiff(db, riff.id, "   ")).toThrow(RiffError);
  });

  it("rejects editing a deleted riff", () => {
    const riff = createRiff(db, { authorId: alice, body: "first" });
    softDeleteRiff(db, riff.id);
    expect(() => editRiff(db, riff.id, "second")).toThrow(RiffError);
  });

  it("rejects editing a riff that does not exist", () => {
    expect(() => editRiff(db, 999, "second")).toThrow(RiffError);
  });
});

describe("listReplies", () => {
  it("returns replies oldest first", () => {
    const parent = createRiff(db, { authorId: alice, body: "parent" });
    const a = createRiff(db, { authorId: bob, body: "one", parentId: parent.id });
    const b = createRiff(db, { authorId: alice, body: "two", parentId: parent.id });
    expect(listReplies(db, parent.id).map((r) => r.id)).toEqual([a.id, b.id]);
  });

  it("returns direct replies only, not the whole subtree", () => {
    const root = createRiff(db, { authorId: alice, body: "root" });
    const first = createRiff(db, { authorId: bob, body: "one", parentId: root.id });
    createRiff(db, { authorId: alice, body: "nested", parentId: first.id });
    expect(listReplies(db, root.id).map((r) => r.id)).toEqual([first.id]);
  });

  it("keeps a deleted reply in the thread as a tombstone", () => {
    const parent = createRiff(db, { authorId: alice, body: "parent" });
    const reply = createRiff(db, { authorId: bob, body: "oops", parentId: parent.id });
    createRiff(db, { authorId: alice, body: "responding to oops", parentId: reply.id });
    softDeleteRiff(db, reply.id);
    const replies = listReplies(db, parent.id);
    expect(replies).toHaveLength(1);
    expect(replies[0]?.body).toBe("");
    expect(replies[0]?.deletedAt).not.toBeNull();
  });
});
