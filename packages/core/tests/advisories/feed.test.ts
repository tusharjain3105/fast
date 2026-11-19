import { beforeAll, describe, expect, it } from "bun:test";

import {
  checkFeedSchema,
  isSemverRange,
  isSemverVersion,
  MAX_SEQUENCE_JUMP,
  parseSignedFeed,
  verifyFeed,
} from "../../src/advisories/feed";
import {
  PINNED_REVOKED_KEYS,
  PINNED_SEQUENCE_FLOOR,
  PLACEHOLDER_PRODUCTION_FEED_URL,
  PRODUCTION_KEY_SET,
} from "../../src/advisories/keys";
import { feedOf, keySetOf, makeKey, signFeed, signPayload, type TestKey } from "./test-keys";

const HW0 = { sequence: 0, revoked: [] };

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
      highWater: HW0,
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
    const result = await verifyFeed(tampered, {
      highWater: HW0,
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "bad-signature" });
  });

  it("unsigned: a feed with no signature is refused", async () => {
    const signed = { payload: JSON.stringify(feedOf()), signatures: [] };
    const result = await verifyFeed(signed, {
      highWater: HW0,
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "unsigned" });
  });

  it("a key not pinned does not count, even under a pinned key's id", async () => {
    const result = await verifyFeed(await signFeed(feedOf(), [stranger]), {
      highWater: HW0,
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "bad-signature" });
    const unknown = await makeKey("key-z");
    const other = await verifyFeed(await signFeed(feedOf(), [unknown]), {
      highWater: HW0,
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(other).toMatchObject({ ok: false, reason: "under-threshold" });
  });

  it("under threshold: one signature where two are required is refused", async () => {
    const keySet = keySetOf([keyA, keyB], 2);
    const one = await verifyFeed(await signFeed(feedOf(), [keyA]), {
      highWater: HW0,
      keySet,
      now: Date.now(),
    });
    expect(one).toMatchObject({ ok: false, reason: "under-threshold" });
    const two = await verifyFeed(await signFeed(feedOf(), [keyA, keyB]), {
      highWater: HW0,
      keySet,
      now: Date.now(),
    });
    expect(two.ok).toBe(true);
  });

  it("the same key signing twice counts once", async () => {
    const signed = await signFeed(feedOf(), [keyA, keyA]);
    const result = await verifyFeed(signed, {
      highWater: HW0,
      keySet: keySetOf([keyA, keyB], 2),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "under-threshold" });
  });

  it("an extra signature named after an Object.prototype member is ignored", async () => {
    const signed = await signFeed(feedOf(), [keyA]);
    for (const keyId of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const extra = { ...signed, signatures: [{ keyId, signature: "AAAA" }, ...signed.signatures] };
      const result = await verifyFeed(extra, {
        highWater: HW0,
        keySet: keySetOf([keyA]),
        now: Date.now(),
      });
      expect(result.ok).toBe(true);
    }
  });

  it("an invalid signature is skipped; only valid ones count towards the threshold", async () => {
    const signed = await signFeed(feedOf(), [keyA]);
    const garbage = { keyId: "key-b", signature: Buffer.alloc(64).toString("base64") };
    const withGarbage = { ...signed, signatures: [garbage, ...signed.signatures] };
    const one = await verifyFeed(withGarbage, {
      highWater: HW0,
      keySet: keySetOf([keyA, keyB]),
      now: Date.now(),
    });
    expect(one.ok).toBe(true);
    if (one.ok) expect(one.signedBy).toEqual(["key-a"]);
    const two = await verifyFeed(withGarbage, {
      highWater: HW0,
      keySet: keySetOf([keyA, keyB], 2),
      now: Date.now(),
    });
    expect(two).toMatchObject({ ok: false, reason: "bad-signature" });
  });

  it("no pinned keys: nothing is trusted", async () => {
    const result = await verifyFeed(await signFeed(feedOf(), [keyA]), {
      highWater: HW0,
      keySet: PRODUCTION_KEY_SET,
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "no-keys" });
  });
});

describe("verifyFeed(): revocation", () => {
  it("revoked: a key pinned as revoked does not count", async () => {
    const result = await verifyFeed(await signFeed(feedOf(), [keyA]), {
      highWater: HW0,
      keySet: keySetOf([keyA, keyB], 1, ["key-a"]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "revoked-key" });
  });

  it("revoked: a key the last accepted feed revoked stays revoked", async () => {
    const highWater = { sequence: 1, revoked: ["key-a"] };
    const result = await verifyFeed(await signFeed(feedOf({ sequence: 2 }), [keyA]), {
      highWater,
      keySet: keySetOf([keyA, keyB]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "revoked-key" });
    const byB = await verifyFeed(await signFeed(feedOf({ sequence: 2 }), [keyB]), {
      highWater,
      keySet: keySetOf([keyA, keyB]),
      now: Date.now(),
    });
    expect(byB.ok).toBe(true);
  });

  it("a feed cannot count the key it revokes", async () => {
    const feed = feedOf({ revokedKeys: ["key-a"] });
    const result = await verifyFeed(await signFeed(feed, [keyA]), {
      highWater: HW0,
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
      highWater: HW0,
      keySet: keySetOf([keyA]),
      now,
    });
    expect(result).toMatchObject({ ok: false, reason: "expired" });
    const cached = await verifyFeed(await signFeed(feed, [keyA]), {
      highWater: HW0,
      keySet: keySetOf([keyA]),
      now,
      allowExpired: true,
    });
    expect(cached.ok).toBe(true);
  });

  it("replayed: a sequence not past the high-water mark is refused", async () => {
    const highWater = { sequence: 5, revoked: [] };
    for (const sequence of [4, 5]) {
      const result = await verifyFeed(await signFeed(feedOf({ sequence }), [keyA]), {
        highWater,
        keySet: keySetOf([keyA]),
        now: Date.now(),
      });
      expect(result).toMatchObject({ ok: false, reason: "replayed" });
    }
    const next = await verifyFeed(await signFeed(feedOf({ sequence: 6 }), [keyA]), {
      highWater,
      keySet: keySetOf([keyA]),
      now: Date.now(),
    });
    expect(next.ok).toBe(true);
    const cached = await verifyFeed(await signFeed(feedOf({ sequence: 5 }), [keyA]), {
      highWater,
      keySet: keySetOf([keyA]),
      now: Date.now(),
      allowSameSequence: true,
    });
    expect(cached.ok).toBe(true);
  });

  it("sequence jump: more than MAX_SEQUENCE_JUMP past the high-water mark is refused", async () => {
    const highWater = { sequence: 10, revoked: [] };
    const atBound = await verifyFeed(
      await signFeed(feedOf({ sequence: 10 + MAX_SEQUENCE_JUMP }), [keyA]),
      { highWater, keySet: keySetOf([keyA]), now: Date.now() },
    );
    expect(atBound.ok).toBe(true);
    const past = await verifyFeed(
      await signFeed(feedOf({ sequence: 11 + MAX_SEQUENCE_JUMP }), [keyA]),
      { highWater, keySet: keySetOf([keyA]), now: Date.now() },
    );
    expect(past).toMatchObject({ ok: false, reason: "sequence-jump" });
    const ratchet = await verifyFeed(
      await signFeed(feedOf({ sequence: Number.MAX_SAFE_INTEGER }), [keyA]),
      { highWater, keySet: keySetOf([keyA]), now: Date.now() },
    );
    expect(ratchet).toMatchObject({ ok: false, reason: "sequence-jump" });
    expect(MAX_SEQUENCE_JUMP).toBe(1000);
  });

  it("revocation is independent of sequence: a high-water revocation holds at any sequence", async () => {
    const highWater = { sequence: 3, revoked: ["key-a"] };
    for (const sequence of [4, 500]) {
      const result = await verifyFeed(await signFeed(feedOf({ sequence }), [keyA]), {
        highWater,
        keySet: keySetOf([keyA, keyB]),
        now: Date.now(),
      });
      expect(result).toMatchObject({ ok: false, reason: "revoked-key" });
    }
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

  it("** only as a whole path segment", () => {
    const shield = (path: string): unknown =>
      withAdvisory({ shields: [{ action: "reject", match: { path } }] });
    expect(() => checkFeedSchema(shield("/api/**"))).not.toThrow();
    expect(() => checkFeedSchema(shield("/api/a**b"))).toThrow("whole segment");
    expect(() => checkFeedSchema(shield("/**/a/**/b/**/c/**"))).not.toThrow();
    expect(() => checkFeedSchema(shield("/**/a/**/b/**/c/**/d/**"))).toThrow("four");
    expect(() =>
      checkFeedSchema(
        withAdvisory({
          shields: [{ action: "stripHeader", header: "x-a", match: { bodyLargerThan: 1 } }],
        }),
      ),
    ).toThrow("bodyLargerThan goes with reject");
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
    expect(() => checkFeedSchema({ ...feedOf(), issuedAt: "later" })).toThrow("issuedAt");
    for (const notUtcIso of [
      "2026-11-16",
      "2026-11-16T10:00:00+05:30",
      "2026-11-16 10:00:00Z",
      "Mon, 16 Nov 2026 10:00:00 GMT",
      "2026-13-01T00:00:00Z",
      "1700000000000",
    ]) {
      expect(() => checkFeedSchema({ ...feedOf(), issuedAt: notUtcIso })).toThrow("issuedAt");
    }
    expect(() => checkFeedSchema({ ...feedOf(), issuedAt: "2026-11-16T10:00:00Z" })).not.toThrow();
    const feed = feedOf();
    expect(() => checkFeedSchema({ ...feed, expiresAt: feed.issuedAt })).toThrow(
      "expiresAt must be after feed.issuedAt",
    );
  });

  it("an invalid payload with a good signature is refused as invalid-schema", async () => {
    const keyC = await makeKey("key-c");
    const signed = await signPayload(JSON.stringify({ ...feedOf(), sequence: -1 }), [keyC]);
    const result = await verifyFeed(signed, {
      highWater: HW0,
      keySet: keySetOf([keyC]),
      now: Date.now(),
    });
    expect(result).toMatchObject({ ok: false, reason: "invalid-schema" });
  });
});

describe("isSemverRange(): only plain comparators", () => {
  it("accepts comparator ranges and alternatives", () => {
    for (const range of [">=0.2.0 <0.2.4", "^0.2.0", "0.2.3", "<1.0.0 || >=2.0.0"]) {
      expect(isSemverRange(range)).toBe(true);
    }
  });

  it("refuses anything else", () => {
    for (const range of ["", "*", "latest", "0.2", ">=0.2.0 <", "x.y.z", "a || b", "<1.0.0-rc.1"]) {
      expect(isSemverRange(range)).toBe(false);
    }
  });
});

describe("isSemverVersion(): digits and dots only", () => {
  it("accepts a release version", () => {
    for (const version of ["0.2.4", "1.0.0", "10.20.30"])
      expect(isSemverVersion(version)).toBe(true);
  });

  it("refuses anything a path could misuse", () => {
    for (const version of [
      "0.2.4-rc.1",
      "0.2.4+build",
      "../../0.2.4",
      "0.2.4/..",
      "01.2.3",
      "0.2",
      " 0.2.4",
      "v0.2.4",
    ]) {
      expect(isSemverVersion(version)).toBe(false);
    }
  });

  it("the schema holds fixed and patch versions to it", () => {
    const feed = feedOf();
    const advisory = feed.advisories[0];
    if (advisory === undefined) throw new Error("no advisory");
    expect(() =>
      checkFeedSchema({ ...feed, advisories: [{ ...advisory, fixed: "0.2.4-rc.1" }] }),
    ).toThrow("fixed");
    expect(() =>
      checkFeedSchema({
        ...feed,
        advisories: [{ ...advisory, patch: { ...advisory.patch, version: "../0.2.4" } }],
      }),
    ).toThrow("patch.version");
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
    expect(PRODUCTION_KEY_SET.revoked).toBe(PINNED_REVOKED_KEYS);
    expect(PINNED_SEQUENCE_FLOOR).toBeGreaterThan(0);
    expect(new URL(PLACEHOLDER_PRODUCTION_FEED_URL).hostname.endsWith(".invalid")).toBe(true);
  });
});
