export type RouteParams = Record<string, string | string[]>;

function decodeSegment(segment: string): string | null {
  // Only an escape changes a segment or can be malformed (PRD-153): most have none.
  if (!segment.includes("%")) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

// Route patterns are a fixed, small set, so each is split once. The bound only guards
// against a caller passing patterns that are not routes.
const PATTERN_CACHE_LIMIT = 1000;
const patternCache = new Map<string, readonly string[]>();

function patternSegments(pattern: string): readonly string[] {
  let segments = patternCache.get(pattern);
  if (segments === undefined) {
    segments = pattern.split("/").filter(Boolean);
    if (patternCache.size >= PATTERN_CACHE_LIMIT) patternCache.clear();
    patternCache.set(pattern, segments);
  }
  return segments;
}

/**
 * A pathname's segments, as `matchSegments` takes them; null for one with an empty segment
 * (`//`), which no pattern matches.
 */
export function pathSegments(pathname: string): readonly string[] | null {
  if (pathname.includes("//")) return null;
  return pathname.split("/").filter(Boolean);
}

/** `matchPath` on a pathname already split by `pathSegments`, for matching it many times. */
export function matchSegments(pattern: string, segments: readonly string[]): RouteParams | null {
  const expected = patternSegments(pattern);
  const params: RouteParams = {};

  for (let i = 0; i < expected.length; i++) {
    const segment = expected[i] as string;
    if (segment.startsWith("*")) {
      const rest = segments.slice(i);
      // A catch-all needs a segment, as [...slug] does in a file name.
      if (rest.length === 0) return null;
      const decoded: string[] = [];
      for (const part of rest) {
        const value = decodeSegment(part);
        if (value === null) return null;
        decoded.push(value);
      }
      params[segment.slice(1) || "slug"] = decoded;
      return params;
    }
    const actual = segments[i];
    if (actual === undefined) return null;
    if (segment.startsWith(":")) {
      const value = decodeSegment(actual);
      if (value === null) return null;
      params[segment.slice(1)] = value;
      continue;
    }
    if (segment !== actual) return null;
  }

  return segments.length === expected.length ? params : null;
}

/**
 * Matches `/users/:id`, `/docs/*rest` and `/docs/*` against a pathname. The one
 * matcher both the server and the browser use, so a param decodes identically
 * on each side of hydration.
 */
export function matchPath(pattern: string, pathname: string): RouteParams | null {
  const segments = pathSegments(pathname);
  return segments === null ? null : matchSegments(pattern, segments);
}
