import { realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/**
 * Resolves a bare specifier to an actual source file.
 *
 * The resolvers this replaces tested candidates with `existsSync`, which is
 * true for a directory. `@fast/core/server` has both `src/server.ts` and a
 * `src/server/` directory beside it, so the bare path won and every production
 * build in the repo died with `EISDIR reading file: .../core/src/server`.
 *
 * Precedence follows the usual bundler order: an explicit file, then the
 * extensions, then a directory's index. A directory is never returned, because
 * handing one to the bundler is the failure this exists to prevent.
 */
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"] as const;

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function resolveSourceFile(target: string): string {
  if (isFile(target)) return target;

  for (const extension of EXTENSIONS) {
    const candidate = `${target}${extension}`;
    if (isFile(candidate)) return candidate;
  }

  for (const extension of EXTENSIONS) {
    const candidate = join(target, `index${extension}`);
    if (isFile(candidate)) return candidate;
  }

  // A directory with no index. Naming the file it lacks makes the bundler
  // report "index.ts not found" instead of EISDIR on the directory itself,
  // which reads as a bundler bug rather than a missing module.
  if (isDirectory(target)) return join(target, "index.ts");

  // Nothing exists here at all. Return the original so the bundler reports the
  // specifier the author actually wrote rather than a guess.
  return target;
}

/**
 * The file a relative import in `importer` names, as Bun resolves it: `"."`,
 * `".."`, `"./dir"` and `"./dir/"` reach the folder's index, `"./file"` gains its
 * extension. The browser has none of these rules, so it has to be handed the file.
 */
export function resolveRelativeImport(specifier: string, importer: string): string {
  const fromDir = dirname(importer);
  try {
    const found = Bun.resolveSync(specifier, fromDir);
    // Bun answers with the real path (/private/tmp on macOS); keep the importer's
    // spelling so a caller comparing it against the project path still matches.
    return join(fromDir, relative(realpathSync(fromDir), found));
  } catch {
    return resolveSourceFile(resolve(fromDir, specifier));
  }
}
