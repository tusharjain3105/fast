// PRD-159: where the production feed lives and the keys that sign it.
//
// PLACEHOLDERS until PRD-159 task 5 (going live): the fast-advisories repo, its Pages URL and
// the production public key do not exist yet. The key set is empty, so every feed is refused
// and a server fetches nothing unless FAST_ADVISORY_FEED names a source. The URL is on the
// reserved `.invalid` domain, which never resolves.

import type { AdvisoryKeySet } from "./feed";

export const PLACEHOLDER_PRODUCTION_FEED_URL = "https://fast-advisories.invalid/feed.json";

export const PRODUCTION_KEY_SET: AdvisoryKeySet = Object.freeze({
  keys: Object.freeze({}),
  threshold: 1,
  revoked: Object.freeze([]),
});
