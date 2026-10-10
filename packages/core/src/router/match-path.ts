export type RouteParams = Record<string, string | string[]>;

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Matches `/users/:id`, `/docs/*rest` and `/docs/*` against a pathname. The one
 * matcher both the server and the browser use, so a param decodes identically
 * on each side of hydration.
 */
export function matchPath(pattern: string, pathname: string): RouteParams | null {
  if (pathname.includes("//")) return null;
  const patternSegments = pattern.split("/").filter(Boolean);
  const pathSegments = pathname.split("/").filter(Boolean);
  const params: RouteParams = {};

  for (let i = 0; i < patternSegments.length; i++) {
    const segment = patternSegments[i];
    if (segment.startsWith("*")) {
      const rest = pathSegments.slice(i);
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
    const actual = pathSegments[i];
    if (actual === undefined) return null;
    if (segment.startsWith(":")) {
      const value = decodeSegment(actual);
      if (value === null) return null;
      params[segment.slice(1)] = value;
      continue;
    }
    if (segment !== actual) return null;
  }

  return pathSegments.length === patternSegments.length ? params : null;
}
