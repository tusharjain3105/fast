// Finding every _middleware.ts under the routes directory (PRD-48).
//
// The whole module is written around one rule: a middleware that cannot be
// loaded makes its paths refuse to serve. The natural shape here is a
// try/catch that skips the bad entry and carries on, and that shape serves
// /admin with no middleware because /admin/_middleware.ts had a typo. Every
// failure below therefore throws.

import fs from "node:fs";
import { join } from "node:path";

import { convertSegment } from "../router/segments";
import { MiddlewareError } from "./errors";
import type { Middleware, MiddlewareEntry } from "./types";

/** The filenames that carry a middleware. */
const MIDDLEWARE_FILES = ["_middleware.ts", "_middleware.js"] as const;

export interface ScanMiddlewareOptions {
  /**
   * Append a cache-busting query so an edited module is picked up. The dev
   * server needs this; a production start does not, and paying it there would
   * re-evaluate every middleware on every scan.
   */
  bustCache?: boolean;
}

function isMiddlewareFile(file: string): boolean {
  return (MIDDLEWARE_FILES as readonly string[]).includes(file);
}

/** Where a middleware lives and what it covers, before anything is imported. */
export interface MiddlewareLocation {
  readonly filePath: string;
  readonly prefix: string;
}

/** A located middleware and how to obtain its module. */
export interface MiddlewareSource extends MiddlewareLocation {
  readonly load: () => unknown;
}

/**
 * Every `_middleware.ts` under `dir` and the prefix it covers, without importing
 * any of them.
 *
 * Split from the import so a build can record the files in its manifest and a
 * built server can load them from there, with no source tree to walk.
 */
export function findMiddlewareFiles(dir: string): MiddlewareLocation[] {
  const found: MiddlewareLocation[] = [];

  function walk(currentDir: string, prefix = ""): void {
    let files: string[] = [];
    try {
      files = fs.readdirSync(currentDir) as string[];
    } catch {
      // An unreadable directory is not a middleware failure. A missing routes
      // tree is the ordinary case for a project that has not made one yet.
      return;
    }

    for (const file of files) {
      const fullPath = join(currentDir, file);
      if (fs.statSync(fullPath).isDirectory()) {
        // `_`-prefixed directories hold shared modules, never routes, so
        // nothing under them has a path a middleware could cover.
        if (file.startsWith("_")) continue;
        walk(fullPath, `${prefix}/${convertSegment(file)}`);
        continue;
      }
      if (isMiddlewareFile(file)) found.push({ filePath: fullPath, prefix });
    }
  }

  walk(dir);
  return found;
}

/**
 * Loads and validates each source, throwing on the first that cannot be used.
 *
 * Shared by the filesystem scan and the built server's manifest, so both refuse
 * the same things in the same words.
 */
export async function loadMiddlewareEntries(
  sources: readonly MiddlewareSource[],
): Promise<MiddlewareEntry[]> {
  const entries: MiddlewareEntry[] = [];
  for (const { filePath, prefix, load } of sources) {
    let module: Record<string, unknown>;
    try {
      module = (await load()) as Record<string, unknown>;
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new MiddlewareError(
        `${filePath} could not be loaded, so the paths it covers cannot be served: ${detail}`,
      );
    }

    const exported = module.default;
    if (typeof exported !== "function") {
      throw new MiddlewareError(
        `${filePath} must default-export a function. A middleware that is not callable ` +
          `would silently cover nothing, so this refuses at startup instead.`,
      );
    }

    entries.push({ prefix, filePath, middleware: exported as Middleware });
  }
  return entries;
}

/**
 * Walks `dir` and returns one entry per `_middleware.ts`, unordered.
 *
 * Unordered because `resolveChain` sorts, and sorting in one place means a
 * caller cannot depend on an accident of directory traversal.
 */
export async function scanMiddleware(
  dir: string,
  options: ScanMiddlewareOptions = {},
): Promise<MiddlewareEntry[]> {
  const sources = findMiddlewareFiles(dir).map((location) => ({
    ...location,
    load: () =>
      import(
        options.bustCache === true ? `${location.filePath}?scan=${Date.now()}` : location.filePath
      ),
  }));
  return loadMiddlewareEntries(sources);
}
