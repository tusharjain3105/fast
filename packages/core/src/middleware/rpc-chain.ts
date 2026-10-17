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

import { convertSegment, hasGroupSegment, isGroupSegment } from "../router/segments";
import { orderChain, resolveChain } from "./resolve";
import type { MiddlewareEntry } from "./types";

function segmentsOf(path: string): string[] {
  return path.split(/[\\/]+/).filter((segment) => segment.length > 0 && segment !== ".");
}

/**
 * The directories between `routesDir` and `modulePath`'s file, router form, with
 * `(name)` groups kept raw; null when the module is outside `routesDir`.
 */
function moduleDirectories(modulePath: string, routesDir: string): string[] | null {
  // One absolute and one relative share no root to compare from.
  if (!Object.is(modulePath.startsWith("/"), routesDir.startsWith("/"))) return null;

  const moduleSegments = segmentsOf(modulePath);
  const routesSegments = segmentsOf(routesDir);
  // Compared by whole segment, so routes-archive/ is not mistaken for routes/.
  const inside =
    moduleSegments.length > routesSegments.length &&
    routesSegments.every((segment, index) => Object.is(segment, moduleSegments[index]));
  if (!inside) return null;

  // The last segment is the filename, which names no path segment.
  return moduleSegments
    .slice(routesSegments.length, -1)
    .map((segment) => (isGroupSegment(segment) ? segment : convertSegment(segment)))
    .filter((segment) => segment.length > 0);
}

/**
 * The router-form pathname for the directory `modulePath` sits in.
 *
 * A module outside `routesDir` maps to `/`, so it runs the root chain and
 * nothing deeper. That is the conservative answer: a helper in `lib/` has no
 * directory a route corresponds to, and inventing one would mean guessing.
 */
export function pathnameForModule(modulePath: string, routesDir: string): string {
  const converted = (moduleDirectories(modulePath, routesDir) ?? []).filter(
    (segment) => !isGroupSegment(segment),
  );
  if (converted.length === 0) return "/";
  return `/${converted.join("/")}`;
}

/**
 * The chain an rpc() defined in `modulePath` runs: the URL middleware above its
 * directory, then the middleware of every `(name)` group its file sits in (PRD-115).
 */
export function resolveModuleChain(
  entries: readonly MiddlewareEntry[],
  modulePath: string,
  routesDir: string,
): MiddlewareEntry[] {
  const directories = moduleDirectories(modulePath, routesDir) ?? [];
  const byUrl = resolveChain(
    entries.filter((entry) => !hasGroupSegment(entry.prefix)),
    pathnameForModule(modulePath, routesDir),
  );
  const byFolder = entries.filter((entry) => {
    if (!hasGroupSegment(entry.prefix)) return false;
    const wanted = segmentsOf(entry.prefix);
    return (
      wanted.length <= directories.length &&
      wanted.every((segment, index) => Object.is(segment, directories[index]))
    );
  });
  return orderChain([...byUrl, ...byFolder]);
}
