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

/**
 * A folder named `(name)` groups files without adding a URL segment (PRD-115).
 * Only a whole name in parentheses counts, so `(a)(b)` or `x(a)` stay literal.
 */
export function isGroupSegment(segment: string): boolean {
  return /^\([^()/\\]+\)$/.test(segment);
}

/** True for a router-form path that passes through a `(name)` group folder. */
export function hasGroupSegment(path: string): boolean {
  return path.split("/").some(isGroupSegment);
}

/**
 * A file or folder name's key in the `routes` object (PRD-161): camelCase over every run of
 * characters that are not letters or digits, so `contact-me`, `contact_me` and `contact.me` all
 * give `contactMe` and `[...path]` gives `path`. The rest of the name keeps its case, and a
 * leading digit stays (`404-help` gives `404Help`). Empty when nothing is left to key by.
 */
export function routeKeySegment(segment: string): string {
  const words = segment.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
  return words
    .map((word, index) => (index === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join("");
}
