/**
 * Hashtag extraction.
 *
 * The rules are deliberately narrow, because the expensive mistakes here are
 * false positives: a URL fragment (`/docs#routing`) or a markdown heading
 * (`## Notes`) silently minting topics that then show up in follow suggestions
 * and the trending list.
 *
 * A tag is a `#` that starts the text or follows whitespace or an opening
 * bracket, followed by letters, digits or underscores, containing at least one
 * letter. Anything else, hyphens and emoji included, ends the tag.
 */

export const MAX_HASHTAG_LENGTH = 64;
export const MAX_HASHTAGS_PER_RIFF = 10;

// Unicode-aware so #日本語 and #café work. The lookbehind is what rejects
// `issue#42` and `docs#routing`: a '#' is only a tag opener at the start of the
// text, after whitespace, or after an opening bracket.
const HASHTAG = /(?<=^|[\s([{])#([\p{L}\p{N}_]+)/gu;

// At least one letter. A tag of pure digits is nearly always "#1" or "#2026",
// and a tag of pure underscores is noise.
const HAS_LETTER = /\p{L}/u;

/**
 * Tags in first-appearance order, lowercased, truncated and deduplicated.
 *
 * Truncation runs before deduplication on purpose: otherwise two tags that are
 * identical up to the length cap store as one row but count as two distinct
 * tags here, which is a cheap way to spam the trending list.
 */
export function extractHashtags(text: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const match of text.matchAll(HASHTAG)) {
    const raw = match[1];
    if (raw === undefined) continue;

    const tag = raw.toLowerCase().slice(0, MAX_HASHTAG_LENGTH);
    if (!HAS_LETTER.test(tag)) continue;
    if (seen.has(tag)) continue;

    seen.add(tag);
    tags.push(tag);
    if (tags.length === MAX_HASHTAGS_PER_RIFF) break;
  }

  return tags;
}
