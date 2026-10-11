// Which middleware chain an rpc() call runs (PRD-48).
//
// /__fast/rpc is one path for every function, so there is no pathname to
// select a chain from. The registry recorded where each function was defined,
// so that is what selects it: server-side, at startup, from the filesystem.
// Nothing in the request influences the answer, which is the only property
// that makes this safe.

//
// Plain string work rather than node:path: this module is reachable from the
// server barrel, which client builds also bundle against a stubbed node:path.

import { convertSegment } from "../router/segments";

function segmentsOf(path: string): string[] {
  return path.split(/[\\/]+/).filter((segment) => segment.length > 0 && segment !== ".");
}

/**
 * The router-form pathname for the directory `modulePath` sits in.
 *
 * A module outside `routesDir` maps to `/`, so it runs the root chain and
 * nothing deeper. That is the conservative answer: a helper in `lib/` has no
 * directory a route corresponds to, and inventing one would mean guessing.
 */
export function pathnameForModule(modulePath: string, routesDir: string): string {
  // One absolute and one relative share no root to compare from.
  if (!Object.is(modulePath.startsWith("/"), routesDir.startsWith("/"))) return "/";

  const moduleSegments = segmentsOf(modulePath);
  const routesSegments = segmentsOf(routesDir);
  // Compared by whole segment, so routes-archive/ is not mistaken for routes/.
  const inside =
    moduleSegments.length > routesSegments.length &&
    routesSegments.every((segment, index) => Object.is(segment, moduleSegments[index]));
  if (!inside) return "/";

  // The last segment is the filename, which names no path segment.
  const directories = moduleSegments.slice(routesSegments.length, -1);
  const converted = directories.map(convertSegment).filter((segment) => segment.length > 0);
  if (converted.length === 0) return "/";

  return `/${converted.join("/")}`;
}
