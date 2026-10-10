/**
 * Converts a file-system path segment into a router segment.
 * e.g., '[id]' -> ':id'
 *       '[...slug]' -> '*'
 */
export function convertSegment(segment: string): string {
  if (segment.startsWith("[...") && segment.endsWith("]")) {
    return "*";
  }
  if (segment.startsWith("[") && segment.endsWith("]")) {
    return `:${segment.slice(1, -1)}`;
  }
  // `index`, `page` and `route` name a file rather than a path segment, so a
  // directory holding any of them maps to the directory's own path.
  if (segment === "index" || segment === "page" || segment === "route") {
    return "";
  }
  return segment;
}
