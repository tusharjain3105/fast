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
  // Only `index` names a file rather than a segment. `page` and `route` stopped
  // being aliases in PRD-74, so a leftover page.tsx serves /.../page.
  if (segment === "index") {
    return "";
  }
  return segment;
}
