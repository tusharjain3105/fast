/**
 * Riffline ranking.
 *
 * Two mechanisms, on purpose:
 *
 *   scoreRiff()  decides what is good, and lets it decay.
 *   buildFeed()  guarantees recent riffs a share of the page regardless.
 *
 * Leaving discovery to the score alone does not work. Whatever weight you give
 * freshness is either small enough that a new account's first riff is invisible
 * or large enough that the feed collapses into reverse-chronological. Reserving
 * slots separates the two questions: the score ranks, the feed builder makes
 * room.
 *
 * Everything here is pure and takes `now` as an argument, so ranking is
 * testable without mocking the clock and reproducible from a stored timestamp.
 */

const HOUR_MS = 3_600_000;

/**
 * How much each reaction moves the score.
 *
 * Dislike outweighs like: it takes fewer people objecting than approving to
 * pull something down, which is what stops a brigade of likes from carrying
 * material that most readers are reporting. 'meh' is barely positive, marking
 * that someone engaged without endorsing.
 *
 * Adding a kind is an entry here plus a row in `reaction_kinds`. An unknown
 * kind scores as zero rather than NaN, so a registry row that lands before the
 * deploy degrades quietly.
 */
export const REACTION_WEIGHTS: Record<string, number> = {
  like: 1,
  dislike: -1.6,
  meh: 0.15,
};

export const RANK_TUNING = {
  /** Exponent on age. Higher means the feed turns over faster. */
  gravity: 1.5,
  /** Added to age before the exponent, so a riff posted now is not divided by zero. */
  decayOffsetHours: 2,
  /** Hours for the freshness boost to halve. */
  freshnessHalfLifeHours: 6,
  /**
   * Size of the freshness boost, in the same units as the decayed quality
   * score. Calibrated so a brand-new riff with no engagement outranks a
   * day-and-a-half-old riff with 200 likes, but loses to a 20-hour-old riff
   * with 300. Above roughly 0.027 the feed becomes chronological; below
   * roughly 0.010 new riffs never surface on score at all.
   */
  freshnessWeight: 0.018,
  /** A reply costs more effort than a tap. */
  replyWeight: 2,
  /** A quote costs effort and carries the riff to a new audience. */
  quoteWeight: 3,
} as const;

export interface ScoreInput {
  /** Epoch milliseconds. */
  createdAt: number;
  /** Reaction kind to count, e.g. `{ like: 12, dislike: 1 }`. */
  reactions: Record<string, number>;
  replies: number;
  quotes: number;
}

/** Raw engagement before dampening. Negative when dislikes dominate. */
function rawEngagement(input: ScoreInput): number {
  let total = 0;
  for (const [kind, count] of Object.entries(input.reactions)) {
    const weight = REACTION_WEIGHTS[kind];
    // An unrecognised kind contributes nothing. Skipping beats multiplying by
    // undefined, which would turn the whole score into NaN and sort randomly.
    if (weight === undefined) continue;
    total += weight * count;
  }
  total += RANK_TUNING.replyWeight * input.replies;
  total += RANK_TUNING.quoteWeight * input.quotes;
  return total;
}

export function scoreRiff(input: ScoreInput, now: number): number {
  // Clock skew between app servers and the database is routine, and a riff
  // stamped in the future would otherwise sit at the top until real time caught
  // up with it. Clamping costs nothing and removes the failure mode.
  const ageHours = Math.max(0, (now - input.createdAt) / HOUR_MS);

  const engagement = rawEngagement(input);
  // Logarithmic so the hundredth like matters far less than the second, and
  // symmetric so a pile of dislikes sinks a riff the same way likes float it.
  const quality = Math.sign(engagement) * Math.log10(1 + Math.abs(engagement));

  const decay = (ageHours + RANK_TUNING.decayOffsetHours) ** -RANK_TUNING.gravity;
  const freshness =
    RANK_TUNING.freshnessWeight * 2 ** (-ageHours / RANK_TUNING.freshnessHalfLifeHours);

  return quality * decay + freshness;
}

export interface Candidate extends ScoreInput {
  id: number;
}

export interface FeedOptions {
  limit: number;
  /** Slots held for recent riffs the score would otherwise bury. */
  freshSlots: number;
  now: number;
}

type Scored<T extends Candidate> = T & { score: number };

/**
 * Descending score, then newest, then highest id.
 *
 * The tie-breaks are not cosmetic. Riffs with identical scores are common (a
 * whole cohort with no engagement yet), and without a total order the sort is
 * free to return them differently on each request, which makes page two skip
 * and repeat rows.
 */
function byScore<T extends Candidate>(a: Scored<T>, b: Scored<T>): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
  return b.id - a.id;
}

function byRecency<T extends Candidate>(a: Scored<T>, b: Scored<T>): number {
  if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
  return b.id - a.id;
}

/**
 * Positions the reserved fresh riffs occupy in a page of `size`.
 *
 * Spread evenly and never index 0: the first thing a reader sees should be the
 * best riff available, not a guaranteed-arbitrary new one.
 */
function freshPositions(size: number, quota: number): number[] {
  const positions: number[] = [];
  for (let i = 1; i <= quota; i++) {
    positions.push(Math.round((i * size) / (quota + 1)));
  }
  return positions;
}

export function buildFeed<T extends Candidate>(
  candidates: readonly T[],
  options: FeedOptions,
): Scored<T>[] {
  const size = Math.min(Math.max(0, Math.trunc(options.limit)), candidates.length);
  if (size === 0) return [];

  const scored: Scored<T>[] = candidates.map((c) => ({ ...c, score: scoreRiff(c, options.now) }));

  // Never spend the top slot on the fresh lane, so a page always opens with the
  // best riff the ranking found.
  const quota = Math.max(0, Math.min(Math.trunc(options.freshSlots), size - 1));

  const ranked = [...scored].sort(byScore);
  const head = ranked.slice(0, size - quota);
  const taken = new Set(head.map((r) => r.id));

  const fresh: Scored<T>[] = [];
  for (const riff of [...scored].sort(byRecency)) {
    if (fresh.length === quota) break;
    // A riff the ranked lane already earned does not also consume a fresh slot;
    // spending one on it would shrink the page instead of widening it.
    if (taken.has(riff.id)) continue;
    fresh.push(riff);
    taken.add(riff.id);
  }

  const page = [...head];
  const positions = freshPositions(size, fresh.length);
  for (let i = 0; i < fresh.length; i++) {
    const at = Math.min(positions[i] ?? page.length, page.length);
    page.splice(at, 0, fresh[i]!);
  }

  return page;
}
