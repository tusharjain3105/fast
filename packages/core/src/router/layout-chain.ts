// The one answer to "which layouts wrap this page" (PRD-110), used by the dev
// server, `fast start`, the static pre-render, nav partials and the client boot.

import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

export const LAYOUT_FILE = "_layout.tsx";

/**
 * Every `_layout.tsx` from `routesDir` down to the page file's directory,
 * outermost first. It follows the file's directory, not its URL, so an
 * `export const path` override keeps the layouts of the folder it sits in.
 * `exists` lets a caller answer from a route index or a build manifest
 * instead of the disk; both paths must be in the same form (absolute or
 * relative to one base).
 */
export function layoutChain(
  routesDir: string,
  pageFile: string,
  exists: (file: string) => boolean = existsSync,
): string[] {
  const rel = relative(routesDir, dirname(pageFile));
  if (rel.startsWith("..") || isAbsolute(rel)) return [];
  const candidates = [join(routesDir, LAYOUT_FILE)];
  let dir = routesDir;
  for (const segment of rel === "" ? [] : rel.split(sep)) {
    dir = join(dir, segment);
    candidates.push(join(dir, LAYOUT_FILE));
  }
  return candidates.filter((file) => exists(file));
}
