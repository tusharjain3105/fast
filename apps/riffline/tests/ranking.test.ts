import { describe, expect, it } from "bun:test";

import {
  buildFeed,
  type Candidate,
  REACTION_WEIGHTS,
  RANK_TUNING,
  scoreRiff,
  type ScoreInput,
} from "../domain/ranking";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 7, 31, 12, 0, 0);

function input(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    createdAt: NOW,
    reactions: {},
    replies: 0,
    quotes: 0,
    ...over,
  };
}

const ageHours = (h: number) => NOW - h * HOUR;

describe("scoreRiff", () => {
  it("is deterministic", () => {
    const i = input({ createdAt: ageHours(3), reactions: { like: 12 }, replies: 2 });
    expect(scoreRiff(i, NOW)).toBe(scoreRiff(i, NOW));
  });

  it("always returns a finite number", () => {
    const cases: ScoreInput[] = [
      input(),
      input({ createdAt: ageHours(10_000) }),
      input({ reactions: { dislike: 5_000_000 } }),
      input({ reactions: { like: 5_000_000 } }),
    ];
    for (const c of cases) expect(Number.isFinite(scoreRiff(c, NOW))).toBe(true);
  });

  describe("engagement", () => {
    it("ranks more likes above fewer, at the same age", () => {
      const at = ageHours(2);
      expect(scoreRiff(input({ createdAt: at, reactions: { like: 50 } }), NOW)).toBeGreaterThan(
        scoreRiff(input({ createdAt: at, reactions: { like: 5 } }), NOW),
      );
    });

    it("pushes a disliked riff below an unengaged one of the same age", () => {
      const at = ageHours(2);
      expect(scoreRiff(input({ createdAt: at, reactions: { dislike: 10 } }), NOW)).toBeLessThan(
        scoreRiff(input({ createdAt: at }), NOW),
      );
    });

    it("treats 'meh' as engagement without endorsement", () => {
      // A 'meh' says someone read it. It should not outrank a like, and it
      // should not bury the riff the way a dislike does.
      const at = ageHours(2);
      const meh = scoreRiff(input({ createdAt: at, reactions: { meh: 10 } }), NOW);
      const like = scoreRiff(input({ createdAt: at, reactions: { like: 10 } }), NOW);
      const dislike = scoreRiff(input({ createdAt: at, reactions: { dislike: 10 } }), NOW);
      expect(meh).toBeLessThan(like);
      expect(meh).toBeGreaterThan(dislike);
    });

    it("weighs a quote above a reply and a reply above a like", () => {
      // Writing something is a stronger signal than tapping a button, and
      // quoting carries the riff to a new audience.
      const at = ageHours(2);
      const like = scoreRiff(input({ createdAt: at, reactions: { like: 5 } }), NOW);
      const reply = scoreRiff(input({ createdAt: at, replies: 5 }), NOW);
      const quote = scoreRiff(input({ createdAt: at, quotes: 5 }), NOW);
      expect(reply).toBeGreaterThan(like);
      expect(quote).toBeGreaterThan(reply);
    });

    it("dampens engagement so ten times the likes is not ten times the score", () => {
      // Without dampening one runaway riff dominates the feed for a day.
      const at = ageHours(2);
      const base = input({ createdAt: at });
      const floor = scoreRiff(base, NOW);
      const ten = scoreRiff(input({ createdAt: at, reactions: { like: 10 } }), NOW) - floor;
      const hundred = scoreRiff(input({ createdAt: at, reactions: { like: 100 } }), NOW) - floor;
      expect(hundred).toBeGreaterThan(ten);
      expect(hundred).toBeLessThan(ten * 10);
    });

    it("ignores a reaction kind it does not know", () => {
      // A kind added to the registry but not yet to the weight table must read
      // as neutral rather than poisoning the score with NaN.
      const at = ageHours(2);
      const unknown = scoreRiff(
        input({ createdAt: at, reactions: { like: 5, sparkle: 999 } }),
        NOW,
      );
      expect(unknown).toBe(scoreRiff(input({ createdAt: at, reactions: { like: 5 } }), NOW));
    });

    it("gives every declared reaction kind a weight", () => {
      // The registry and the weight table drifting apart is exactly how the
      // previous test's NaN would slip into production.
      for (const kind of ["like", "dislike", "meh"]) {
        expect(typeof REACTION_WEIGHTS[kind]).toBe("number");
      }
    });
  });

  describe("age", () => {
    it("ranks a newer riff above an older one with equal engagement", () => {
      const reactions = { like: 20 };
      expect(scoreRiff(input({ createdAt: ageHours(1), reactions }), NOW)).toBeGreaterThan(
        scoreRiff(input({ createdAt: ageHours(24), reactions }), NOW),
      );
    });

    it("decays monotonically as a riff ages", () => {
      const reactions = { like: 20 };
      let previous = Infinity;
      for (const h of [0, 1, 3, 6, 12, 24, 72, 240]) {
        const score = scoreRiff(input({ createdAt: ageHours(h), reactions }), NOW);
        expect(score).toBeLessThan(previous);
        previous = score;
      }
    });

    it("gives a brand-new riff with no engagement a positive score", () => {
      // The whole point of the freshness term: something posted a second ago has
      // had no chance to earn engagement and must still be visible.
      expect(scoreRiff(input(), NOW)).toBeGreaterThan(0);
    });

    it("floats a brand-new unengaged riff above a day-old well-liked one", () => {
      const fresh = scoreRiff(input(), NOW);
      const stale = scoreRiff(input({ createdAt: ageHours(36), reactions: { like: 200 } }), NOW);
      expect(fresh).toBeGreaterThan(stale);
    });

    it("lets a well-liked riff outrank a brand-new one within the freshness window", () => {
      // Freshness must be a boost, not an override, or the feed is just reverse
      // chronological with extra steps.
      const hot = scoreRiff(input({ createdAt: ageHours(1), reactions: { like: 200 } }), NOW);
      expect(hot).toBeGreaterThan(scoreRiff(input(), NOW));
    });

    it("clamps a future timestamp to the present rather than scoring it above everything", () => {
      // Clock skew between an app server and the database is normal. A riff
      // dated ten minutes ahead must not become permanently unbeatable.
      const future = scoreRiff(input({ createdAt: NOW + 10 * 60_000 }), NOW);
      expect(future).toBe(scoreRiff(input({ createdAt: NOW }), NOW));
    });

    it("keeps a very old riff finite and near zero", () => {
      const ancient = scoreRiff(
        input({ createdAt: ageHours(24 * 365), reactions: { like: 500 } }),
        NOW,
      );
      expect(Number.isFinite(ancient)).toBe(true);
      expect(Math.abs(ancient)).toBeLessThan(0.01);
    });
  });

  it("exposes its tuning constants", () => {
    // Ranking behaviour is a product decision. Naming the knobs keeps them
    // reviewable instead of buried as literals in an expression.
    expect(RANK_TUNING.gravity).toBeGreaterThan(0);
    expect(RANK_TUNING.freshnessHalfLifeHours).toBeGreaterThan(0);
    expect(RANK_TUNING.freshnessWeight).toBeGreaterThan(0);
  });
});

describe("buildFeed", () => {
  function candidate(id: number, over: Partial<Candidate> = {}): Candidate {
    return {
      id,
      createdAt: ageHours(48),
      reactions: {},
      replies: 0,
      quotes: 0,
      ...over,
    };
  }

  it("returns an empty feed for no candidates", () => {
    expect(buildFeed([], { limit: 10, freshSlots: 2, now: NOW })).toEqual([]);
  });

  it("returns every candidate when there are fewer than the limit", () => {
    const items = [candidate(1), candidate(2), candidate(3)];
    expect(buildFeed(items, { limit: 10, freshSlots: 2, now: NOW })).toHaveLength(3);
  });

  it("never exceeds the limit", () => {
    const items = Array.from({ length: 50 }, (_, i) => candidate(i));
    expect(buildFeed(items, { limit: 10, freshSlots: 3, now: NOW })).toHaveLength(10);
  });

  it("never repeats a riff", () => {
    const items = [
      ...Array.from({ length: 20 }, (_, i) => candidate(i, { reactions: { like: 20 - i } })),
      ...Array.from({ length: 5 }, (_, i) => candidate(100 + i, { createdAt: ageHours(0.1 * i) })),
    ];
    const feed = buildFeed(items, { limit: 12, freshSlots: 3, now: NOW });
    expect(new Set(feed.map((r) => r.id)).size).toBe(feed.length);
  });

  it("orders the ranked lane by descending score", () => {
    const items = [
      candidate(1, { reactions: { like: 1 } }),
      candidate(2, { reactions: { like: 100 } }),
      candidate(3, { reactions: { like: 10 } }),
    ];
    expect(buildFeed(items, { limit: 3, freshSlots: 0, now: NOW }).map((r) => r.id)).toEqual([
      2, 3, 1,
    ]);
  });

  it("breaks ties by newest, then by highest id", () => {
    // Two riffs with identical scores must not swap places between requests, or
    // page 2 skips and repeats rows.
    const items = [candidate(1), candidate(3), candidate(2)];
    const once = buildFeed(items, { limit: 3, freshSlots: 0, now: NOW }).map((r) => r.id);
    const twice = buildFeed([...items].reverse(), { limit: 3, freshSlots: 0, now: NOW }).map(
      (r) => r.id,
    );
    expect(once).toEqual(twice);
    expect(once).toEqual([3, 2, 1]);
  });

  it("reserves slots for recent riffs that ranking alone would bury", () => {
    // Twenty heavily-liked riffs would otherwise fill every slot, and a new
    // account's first riff would never be seen by anyone.
    const popular = Array.from({ length: 20 }, (_, i) =>
      candidate(i, { createdAt: ageHours(20), reactions: { like: 300 } }),
    );
    const newcomers = [
      candidate(900, { createdAt: ageHours(0.2) }),
      candidate(901, { createdAt: ageHours(0.3) }),
    ];
    const feed = buildFeed([...popular, ...newcomers], { limit: 10, freshSlots: 2, now: NOW });
    expect(feed.map((r) => r.id)).toContain(900);
    expect(feed.map((r) => r.id)).toContain(901);
  });

  it("does not waste a fresh slot on a riff the ranked lane already picked", () => {
    const items = [
      candidate(1, { createdAt: ageHours(0.1), reactions: { like: 500 } }),
      ...Array.from({ length: 9 }, (_, i) => candidate(10 + i, { createdAt: ageHours(30) })),
    ];
    const feed = buildFeed(items, { limit: 5, freshSlots: 2, now: NOW });
    expect(feed.filter((r) => r.id === 1)).toHaveLength(1);
    expect(feed).toHaveLength(5);
  });

  it("fills the feed from the ranked lane when there is nothing fresh to inject", () => {
    const items = Array.from({ length: 10 }, (_, i) => candidate(i, { createdAt: ageHours(200) }));
    expect(buildFeed(items, { limit: 5, freshSlots: 3, now: NOW })).toHaveLength(5);
  });

  it("places fresh riffs below the top slot", () => {
    // The first thing a reader sees should be the best riff available, not a
    // guaranteed-random new one.
    const popular = Array.from({ length: 10 }, (_, i) =>
      candidate(i, { createdAt: ageHours(20), reactions: { like: 300 } }),
    );
    const fresh = candidate(900, { createdAt: ageHours(0.2) });
    const feed = buildFeed([...popular, fresh], { limit: 8, freshSlots: 1, now: NOW });
    expect(feed[0]?.id).not.toBe(900);
    expect(feed.map((r) => r.id)).toContain(900);
  });

  it("ignores a freshSlots larger than the limit", () => {
    const items = Array.from({ length: 10 }, (_, i) => candidate(i));
    expect(buildFeed(items, { limit: 3, freshSlots: 99, now: NOW })).toHaveLength(3);
  });

  it("treats a negative limit as an empty feed", () => {
    expect(buildFeed([candidate(1)], { limit: -1, freshSlots: 1, now: NOW })).toEqual([]);
  });

  it("leaves the caller's array untouched", () => {
    const items = [candidate(1), candidate(2), candidate(3)];
    const snapshot = items.map((r) => r.id);
    buildFeed(items, { limit: 3, freshSlots: 1, now: NOW });
    expect(items.map((r) => r.id)).toEqual(snapshot);
  });

  it("attaches the score it used to each entry", () => {
    const feed = buildFeed([candidate(1, { reactions: { like: 10 } })], {
      limit: 1,
      freshSlots: 0,
      now: NOW,
    });
    expect(feed[0]?.score).toBeCloseTo(scoreRiff(feed[0]!, NOW), 10);
  });
});
