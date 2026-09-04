import { describe, expect, it } from "bun:test";

import { extractHashtags, MAX_HASHTAGS_PER_RIFF, MAX_HASHTAG_LENGTH } from "../domain/hashtags";

describe("extractHashtags", () => {
  it("finds a single tag", () => {
    expect(extractHashtags("shipping #fast today")).toEqual(["fast"]);
  });

  it("finds several tags in the order they appear", () => {
    expect(extractHashtags("#bun then #rust then #sqlite")).toEqual(["bun", "rust", "sqlite"]);
  });

  it("finds a tag at the very start and the very end", () => {
    expect(extractHashtags("#first middle #last")).toEqual(["first", "last"]);
  });

  it("returns nothing for text with no tags", () => {
    expect(extractHashtags("just a plain riff")).toEqual([]);
  });

  it("returns nothing for empty text", () => {
    expect(extractHashtags("")).toEqual([]);
  });

  describe("normalisation", () => {
    it("lowercases tags", () => {
      expect(extractHashtags("#Fast #RUST")).toEqual(["fast", "rust"]);
    });

    it("collapses case variants into one tag", () => {
      // #Fast and #fast are the same topic; storing both splits the feed.
      expect(extractHashtags("#Fast and #fast and #FAST")).toEqual(["fast"]);
    });

    it("keeps the first occurrence when deduplicating", () => {
      expect(extractHashtags("#b #a #b")).toEqual(["b", "a"]);
    });
  });

  describe("boundaries", () => {
    it("ignores a hash in the middle of a word", () => {
      expect(extractHashtags("issue#42 filed")).toEqual([]);
    });

    it("ignores a URL fragment", () => {
      // The single most common false positive: every anchor link would otherwise
      // create a hashtag.
      expect(extractHashtags("see https://fast.dev/docs#routing for details")).toEqual([]);
    });

    it("ignores a bare hash", () => {
      expect(extractHashtags("# not a tag")).toEqual([]);
    });

    it("ignores a doubled hash", () => {
      // '##fast' reads as emphasis or a markdown heading, not a tag.
      expect(extractHashtags("##fast")).toEqual([]);
    });

    it("stops the tag at trailing punctuation", () => {
      expect(extractHashtags("love #rust, really #rust.")).toEqual(["rust"]);
    });

    it("stops the tag at an emoji", () => {
      expect(extractHashtags("#fast\u{1F525} burns")).toEqual(["fast"]);
    });

    it("reads a tag after a newline", () => {
      expect(extractHashtags("line one\n#fast")).toEqual(["fast"]);
    });

    it("reads a tag after an opening bracket", () => {
      expect(extractHashtags("(#fast)")).toEqual(["fast"]);
    });
  });

  describe("allowed characters", () => {
    it("accepts digits and underscores inside a tag", () => {
      expect(extractHashtags("#web_3 #v2")).toEqual(["web_3", "v2"]);
    });

    it("accepts a tag that begins with an underscore", () => {
      expect(extractHashtags("#_draft")).toEqual(["_draft"]);
    });

    it("accepts non-Latin scripts", () => {
      expect(extractHashtags("#日本語 and #café")).toEqual(["日本語", "café"]);
    });

    it("stops at a hyphen rather than splitting the tag", () => {
      expect(extractHashtags("#fast-lane")).toEqual(["fast"]);
    });

    it("rejects a tag made only of digits", () => {
      // '#1' and '#2026' are almost always ranking or year talk, not topics.
      expect(extractHashtags("ranked #1 in #2026")).toEqual([]);
    });

    it("rejects a tag made only of underscores", () => {
      expect(extractHashtags("#___")).toEqual([]);
    });

    it("accepts a tag that mixes digits with at least one letter", () => {
      expect(extractHashtags("#w3c")).toEqual(["w3c"]);
    });
  });

  describe("limits", () => {
    it("truncates a tag longer than the maximum", () => {
      const long = "a".repeat(MAX_HASHTAG_LENGTH + 20);
      expect(extractHashtags(`#${long}`)).toEqual(["a".repeat(MAX_HASHTAG_LENGTH)]);
    });

    it("collapses two tags that differ only past the truncation point", () => {
      // Truncation happens before deduplication, otherwise a spammer can mint
      // unlimited distinct tags that all store identically.
      const base = "a".repeat(MAX_HASHTAG_LENGTH);
      expect(extractHashtags(`#${base}xx #${base}yy`)).toEqual([base]);
    });

    it("keeps only the first N distinct tags", () => {
      const text = Array.from({ length: MAX_HASHTAGS_PER_RIFF + 5 }, (_, i) => `#t${i}a`).join(" ");
      const tags = extractHashtags(text);
      expect(tags).toHaveLength(MAX_HASHTAGS_PER_RIFF);
      expect(tags[0]).toBe("t0a");
    });
  });
});
