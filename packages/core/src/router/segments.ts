/**
 * Converts a file-system path segment into a router segment.
 * e.g., '[id]' -> ':id'
 *       '[...slug]' -> '*slug'
 */
export function convertSegment(segment: string): string {
  // The name rides along so a catch-all's params key matches the file: [...rest] gives params.rest.
  if (segment.startsWith("[...") && segment.endsWith("]")) {
    return `*${segment.slice(4, -1)}`;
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
