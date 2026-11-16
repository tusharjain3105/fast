import { beforeAll, describe, expect, it } from "bun:test";

import {
  checkFeedSchema,
  isSemverRange,
  parseSignedFeed,
  verifyFeed,
} from "../../src/advisories/feed";
import { PLACEHOLDER_PRODUCTION_FEED_URL, PRODUCTION_KEY_SET } from "../../src/advisories/keys";
import { feedOf, keySetOf, makeKey, signFeed, signPayload, type TestKey } from "./test-keys";

let keyA: TestKey;
let keyB: TestKey;
let stranger: TestKey;

beforeAll(async () => {
  keyA = await makeKey("key-a");
  keyB = await makeKey("key-b");
  stranger = await makeKey("key-a");
});

// ---------------------------------------------------------------------------
// Task 2: verifyFeed
// ---------------------------------------------------------------------------

describe("verifyFeed(): signatures", () => {
  it("valid: accepts a feed signed by a pinned key", async () => {
    const result = await verifyFeed(await signFeed(feedOf(), [keyA]), {
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.feed.sequence).toBe(1);
      expect(result.signedBy).toEqual(["key-a"]);
    }
  });

  it("tampered: a payload changed after signing is refused", async () => {
    const signed = await signFeed(feedOf(), [keyA]);
    const tampered = { ...signed, payload: signed.payload.replace("critical", "low") };
    const result = await verifyFeed(tampered, { keySet: keySetOf([keyA]), now: Date.now() });
    expect(result).toMatchObject({ ok: false, reason: "bad-signature" });
  });

  it("unsigned: a feed with no signature is refused", async () => {
    const signed = { payload: JSON.stringify(feedOf()), signatures: [] };
    const result = await verifyFeed(signed, { keySet: keySetOf([keyA]), now: Date.now() });
    expect(result).toMatchObject({ ok: false, reason: "unsigned" });
  });

  it("a key not pinned does not count, even under a pinned key's id", async () => {
    const result = await verifyFeed(await signFeed(feedOf(), [stranger]), {
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "bad-signature" });
    const unknown = await makeKey("key-z");
    const other = await verifyFeed(await signFeed(feedOf(), [unknown]), {
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(other).toMatchObject({ ok: false, reason: "under-threshold" });
  });

  it("under threshold: one signature where two are required is refused", async () => {
    const keySet = keySetOf([keyA, keyB], 2);
    const one = await verifyFeed(await signFeed(feedOf(), [keyA]), { keySet, now: Date.now() });
    expect(one).toMatchObject({ ok: false, reason: "under-threshold" });
    const two = await verifyFeed(await signFeed(feedOf(), [keyA, keyB]), {
      keySet,
      now: Date.now(),
    });
    expect(two.ok).toBe(true);
  });

  it("the same key signing twice counts once", async () => {
    const signed = await signFeed(feedOf(), [keyA, keyA]);
    const result = await verifyFeed(signed, {
      keySet: keySetOf([keyA, keyB], 2),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "under-threshold" });
  });

  it("no pinned keys: nothing is trusted", async () => {
    const result = await verifyFeed(await signFeed(feedOf(), [keyA]), {
      keySet: PRODUCTION_KEY_SET,
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "no-keys" });
  });
});

describe("verifyFeed(): revocation", () => {
  it("revoked: a key pinned as revoked does not count", async () => {
    const result = await verifyFeed(await signFeed(feedOf(), [keyA]), {
      keySet: keySetOf([keyA, keyB], 1, ["key-a"]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "revoked-key" });
  });

  it("revoked: a key the last accepted feed revoked stays revoked", async () => {
    const previous = feedOf({ sequence: 1, revokedKeys: ["key-a"] });
    const result = await verifyFeed(await signFeed(feedOf({ sequence: 2 }), [keyA]), {
      keySet: keySetOf([keyA, keyB]),
      now: Date.now(),
      previous,
    });
    expect(result).toMatchObject({ ok: false, reason: "revoked-key" });
    const byB = await verifyFeed(await signFeed(feedOf({ sequence: 2 }), [keyB]), {
      keySet: keySetOf([keyA, keyB]),
      now: Date.now(),
      previous,
    });
    expect(byB.ok).toBe(true);
  });

  it("a feed cannot count the key it revokes", async () => {
    const feed = feedOf({ revokedKeys: ["key-a"] });
    const result = await verifyFeed(await signFeed(feed, [keyA]), {
      keySet: keySetOf([keyA, keyB]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "revoked-key" });
  });
});

describe("verifyFeed(): expiry and replay", () => {
  it("expired: refused after expiresAt", async () => {
    const now = Date.now();
    const feed = feedOf({ expiresAt: new Date(now - 1).toISOString() }, now);
    const result = await verifyFeed(await signFeed(feed, [keyA]), {
      keySet: keySetOf([keyA]),
      now,
    });
    expect(result).toMatchObject({ ok: false, reason: "expired" });
    const cached = await verifyFeed(await signFeed(feed, [keyA]), {
      keySet: keySetOf([keyA]),
      now,
      allowExpired: true,
    });
    expect(cached.ok).toBe(true);
  });

  it("replayed: a sequence not past the last accepted one is refused", async () => {
    const previous = feedOf({ sequence: 5 });
    for (const sequence of [4, 5]) {
      const result = await verifyFeed(await signFeed(feedOf({ sequence }), [keyA]), {
        keySet: keySetOf([keyA]),
        now: Date.now(),
        previous,
      });
      expect(result).toMatchObject({ ok: false, reason: "replayed" });
    }
    const next = await verifyFeed(await signFeed(feedOf({ sequence: 6 }), [keyA]), {
      keySet: keySetOf([keyA]),
      now: Date.now(),
      previous,
    });
    expect(next.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 2: the feed schema
// ---------------------------------------------------------------------------

describe("checkFeedSchema(): advisories", () => {
  function withAdvisory(change: Record<string, unknown>): unknown {
    const feed = feedOf();
    return { ...feed, advisories: [{ ...feed.advisories[0], ...change }] };
  }

  it("accepts a full advisory, and one with only the required fields", () => {
    expect(() => checkFeedSchema(feedOf())).not.toThrow();
    const minimal = {
      id: "FAST-1",
      severity: "low",
      package: "@fast/cli",
      affected: "<0.2.4",
      fixed: "0.2.4",
      rebuild: true,
    };
    expect(() => checkFeedSchema({ ...feedOf(), advisories: [minimal] })).not.toThrow();
  });

  it("refuses an unknown field at any level", () => {
    expect(() => checkFeedSchema({ ...feedOf(), extra: 1 })).toThrow('unknown field "extra"');
    expect(() => checkFeedSchema(withAdvisory({ script: "rm -rf /" }))).toThrow("script");
    expect(() =>
      checkFeedSchema(withAdvisory({ shields: [{ action: "reject", match: { regex: ".*" } }] })),
    ).toThrow("regex");
  });

  it("refuses a bad severity, package, range, version or sha512", () => {
    expect(() => checkFeedSchema(withAdvisory({ severity: "urgent" }))).toThrow("severity");
    expect(() => checkFeedSchema(withAdvisory({ package: "left-pad" }))).toThrow("package");
    expect(() => checkFeedSchema(withAdvisory({ affected: "garbage" }))).toThrow("affected");
    expect(() => checkFeedSchema(withAdvisory({ fixed: "0.2" }))).toThrow("fixed");
    expect(() =>
      checkFeedSchema(
        withAdvisory({ patch: { name: "@fast/core", version: "0.2.4", sha512: "abc" } }),
      ),
    ).toThrow("sha512");
    expect(() => checkFeedSchema(withAdvisory({ rebuild: "yes" }))).toThrow("rebuild");
  });

  it("refuses a shield that is not data the matcher knows", () => {
    expect(() =>
      checkFeedSchema(withAdvisory({ shields: [{ action: "eval", match: { path: "/" } }] })),
    ).toThrow("action");
    expect(() =>
      checkFeedSchema(withAdvisory({ shields: [{ action: "reject", status: 500, match: {} }] })),
    ).toThrow("status");
    expect(() =>
      checkFeedSchema(withAdvisory({ shields: [{ action: "reject", match: {} }] })),
    ).toThrow("match on something");
    expect(() =>
      checkFeedSchema(
        withAdvisory({ shields: [{ action: "stripHeader", header: "x-middleware-subrequest" }] }),
      ),
    ).toThrow("match");
  });

  it("refuses a bad sequence or timestamp", () => {
    expect(() => checkFeedSchema({ ...feedOf(), sequence: 0 })).toThrow("sequence");
    expect(() => checkFeedSchema({ ...feedOf(), sequence: 1.5 })).toThrow("sequence");
    expect(() => checkFeedSchema({ ...feedOf(), expiresAt: "soon" })).toThrow("expiresAt");
    expect(() => checkFeedSchema({ ...feedOf(), schema: 2 })).toThrow("schema");
  });

  it("an invalid payload with a good signature is refused as invalid-schema", async () => {
    const keyC = await makeKey("key-c");
    const signed = await signPayload(JSON.stringify({ ...feedOf(), sequence: -1 }), [keyC]);
    const result = await verifyFeed(signed, { keySet: keySetOf([keyC]), now: Date.now() });
    expect(result).toMatchObject({ ok: false, reason: "invalid-schema" });
  });
});

describe("isSemverRange(): only plain comparators", () => {
  it("accepts comparator ranges and alternatives", () => {
    for (const range of [">=0.2.0 <0.2.4", "^0.2.0", "0.2.3", "<1.0.0-rc.1 || >=2.0.0"]) {
      expect(isSemverRange(range)).toBe(true);
    }
  });

  it("refuses anything else", () => {
    for (const range of ["", "*", "latest", "0.2", ">=0.2.0 <", "x.y.z", "a || b"]) {
      expect(isSemverRange(range)).toBe(false);
    }
  });
});

describe("parseSignedFeed(): the envelope", () => {
  it("reads an envelope and refuses anything else", () => {
    expect(parseSignedFeed('{"payload":"{}","signatures":[]}')).toEqual({
      payload: "{}",
      signatures: [],
    });
    expect(parseSignedFeed("not json")).toBeNull();
    expect(parseSignedFeed('{"payload":1}')).toBeNull();
    expect(parseSignedFeed('{"payload":"{}","signatures":[{"keyId":1}]}')).toBeNull();
    expect(parseSignedFeed(" ".repeat(1_048_577))).toBeNull();
  });
});

describe("production keys: placeholders until task 5", () => {
  it("pins no key and names an address that never resolves", () => {
    expect(Object.keys(PRODUCTION_KEY_SET.keys)).toEqual([]);
    expect(new URL(PLACEHOLDER_PRODUCTION_FEED_URL).hostname.endsWith(".invalid")).toBe(true);
  });
});
