// PRD-154 step 4 review: Studio runs the app's own `fast dev`, the @fast/cli the app installed,
// so the dev server matches the @fast/core it imports. Studio's own CLI, which may be newer than
// the app's core, runs it only when the app has no @fast/cli at all.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

export interface DevCli {
  /** "app": the app's installed @fast/cli. "studio": Studio's own, as a fallback. */
  source: "app" | "studio";
  /** The CLI's entry file, run with Studio's bun. */
  entry: string;
  version: string | null;
}

/** The fast bin of an installed @fast/cli, or null when it has none that exists in it. */
function installedCli(pkgDir: string): DevCli | null {
  let pkg: { version?: unknown; bin?: unknown };
  try {
    pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as typeof pkg;
  } catch {
    return null;
  }
  const bin =
    typeof pkg.bin === "string"
      ? pkg.bin
      : typeof pkg.bin === "object" && pkg.bin !== null
        ? (pkg.bin as Record<string, unknown>).fast
        : undefined;
  if (typeof bin !== "string") return null;
  const entry = resolve(pkgDir, bin);
  if (!entry.startsWith(`${pkgDir}${sep}`) || !existsSync(entry)) return null;
  return {
    source: "app",
    entry: realpathSync(entry),
    version: typeof pkg.version === "string" ? pkg.version : null,
  };
}

/**
 * The CLI whose `fast dev` serves the app: the nearest node_modules/@fast/cli from the app's
 * folder up, as the app's own `bun run dev` would find it, else Studio's.
 */
export function resolveDevCli(
  root: string,
  studio: { entry: string; version: string | null },
): DevCli {
  let dir = resolve(root);
  for (;;) {
    const pkgDir = join(dir, "node_modules", "@fast", "cli");
    if (existsSync(join(pkgDir, "package.json"))) {
      // The nearest install is the one the app resolves; a broken one is not skipped for another.
      return installedCli(realpathSync(pkgDir)) ?? fallback();
    }
    const parent = dirname(dir);
    if (Object.is(parent, dir)) return fallback();
    dir = parent;
  }

  function fallback(): DevCli {
    return { source: "studio", entry: studio.entry, version: studio.version };
  }
}

/** One line for Studio's log about which `fast dev` runs the app. */
export function describeDevCli(cli: DevCli): string {
  const version = cli.version === null ? "" : ` ${cli.version}`;
  if (cli.source === "app") return `fast dev: the app's own @fast/cli${version}`;
  return `fast dev: Studio's own @fast/cli${version}, because the app has no @fast/cli installed`;
}
