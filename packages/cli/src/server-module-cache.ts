// Server-side module invalidation for dev.
//
// The dev server imports a page as `page.tsx?v=<generation>`, which re-runs the
// page after every edit. Its own imports resolve without the query, so Bun keeps
// answering them from its module cache: edit a component the page imports and
// the server renders the old one until it restarts, reload or not.
//
// Only the edited module and the modules that reach it are dropped. Evicting the
// whole project would also re-run a database client or a module-level store on
// every save.

import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";

import { importSpecifiers } from "./import-graph";

/** A cache key without its query: `/app/routes/index.tsx?v=3` is `/app/routes/index.tsx`. */
function pathOf(key: string): string {
  return key.split("?")[0] as string;
}

function isProjectModule(path: string, roots: readonly string[]): boolean {
  return (
    roots.some((root) => path.startsWith(root + sep)) && !path.includes(`${sep}node_modules${sep}`)
  );
}

/**
 * Bun's cache keys are not consistently real paths: one tree can appear under
 * both /var/... and /private/var/... on macOS, and a symlinked project the same
 * way. Every path is compared by its real path. A deleted file has none of its
 * own, so its directory is resolved instead.
 */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    try {
      return join(realpathSync(dirname(path)), basename(path));
    } catch {
      return path;
    }
  }
}

/**
 * Removes `changedFile` and every cached project module that imports it,
 * transitively, from Bun's module cache. Returns the evicted cache keys; empty
 * when the server never loaded the file.
 *
 * Edges are read from the source on disk at the time of the change. A module
 * that dropped its import of `changedFile` since it was loaded is then spared,
 * which is harmless: it no longer depends on the edit.
 */
export function evictServerModules(changed: string, root: string): string[] {
  const changedFile = realPath(changed);
  const roots = Array.from(new Set([root, realPath(root)]));
  const cache = require.cache as Record<string, unknown>;
  const keysByPath = new Map<string, string[]>();
  for (const key of Object.keys(cache)) {
    if (!isProjectModule(pathOf(key), roots)) continue;
    const path = realPath(pathOf(key));
    const keys = keysByPath.get(path) ?? [];
    keys.push(key);
    keysByPath.set(path, keys);
  }
  if (!keysByPath.has(changedFile)) return [];

  // Imported path -> the cached paths that import it.
  const importers = new Map<string, Set<string>>();
  for (const path of keysByPath.keys()) {
    let source: string;
    try {
      source = readFileSync(path, "utf8");
    } catch {
      // Deleted since it was loaded. Its importers are reached through the changed file anyway.
      continue;
    }
    for (const specifier of importSpecifiers(source)) {
      let target: string;
      try {
        target = realPath(Bun.resolveSync(specifier, dirname(path)));
      } catch {
        // A virtual module such as ~icons/*, or an import the edit just broke.
        continue;
      }
      const set = importers.get(target) ?? new Set<string>();
      set.add(path);
      importers.set(target, set);
    }
  }

  const affected = new Set<string>([changedFile]);
  const queue = [changedFile];
  while (queue.length > 0) {
    const current = queue.pop() as string;
    for (const importer of importers.get(current) ?? []) {
      if (affected.has(importer)) continue;
      affected.add(importer);
      queue.push(importer);
    }
  }

  const evicted: string[] = [];
  for (const path of affected) {
    for (const key of keysByPath.get(path) ?? []) {
      delete cache[key];
      evicted.push(key);
    }
  }
  return evicted;
}
