// PRD-159: where the production feed lives and the keys that sign it.
//
// PLACEHOLDERS until PRD-159 task 5 (going live): the fast-advisories repo, its Pages URL and
// the production public key do not exist yet. The key set is empty, so every feed is refused
// and a server fetches nothing unless FAST_ADVISORY_FEED names a source. The URL is on the
// reserved `.invalid` domain, which never resolves.

import type { AdvisoryKeySet } from "./feed";

export const PLACEHOLDER_PRODUCTION_FEED_URL = "https://fast-advisories.invalid/feed.json";

/**
 * Revoked key ids shipped in code: refused whatever any feed or cache says. A key is added here
 * in the patch release that follows its revocation.
 */
export const PINNED_REVOKED_KEYS: readonly string[] = Object.freeze([]);

export const PRODUCTION_KEY_SET: AdvisoryKeySet = Object.freeze({
  keys: Object.freeze({}),
  threshold: 1,
  revoked: PINNED_REVOKED_KEYS,
});

/**
 * The sequence a server with no cache starts from: a feed must be past it, and within
 * MAX_SEQUENCE_JUMP of it. Raised in releases to the latest published sequence, so a fresh
 * install never accepts a replayed old feed.
 */
export const PINNED_SEQUENCE_FLOOR = 1;

const TEST_KEY_SET = Symbol.for("fast.advisories.testKeySet");

/**
 * The key set a server verifies the feed with: the production one. Fast's own end-to-end tests
 * put a test key set on globalThis from a `--preload` module; setting it takes running code in
 * the process already, which could do anything a forged feed could.
 */
export function advisoryKeySet(): AdvisoryKeySet {
  const override = (globalThis as Record<symbol, unknown>)[TEST_KEY_SET];
  return (override as AdvisoryKeySet | undefined) ?? PRODUCTION_KEY_SET;
}
