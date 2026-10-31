// Where an app's route files live (PRD-97): routes/ unless fast.config.ts says
// otherwise through `routesDir`.

import { existsSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export const DEFAULT_ROUTES_DIR = "routes";

export interface RoutesDir {
  /** Absolute path of the directory. */
  dir: string;
  /** Project-relative, forward slashes: "routes", or what routesDir names. */
  name: string;
}

export const PAGES_ONLY_MESSAGE =
  'This app keeps its routes in pages/, but Fast reads routes/: run `git mv pages routes`, or set `routesDir: "pages"` in fast.config.ts.';

/**
 * The route directory for `projectPath`, given the `routesDir` field of its
 * fast.config.ts (undefined when it has none).
 *
 * An app with pages/ and no routes/ is refused rather than read: a silent
 * fallback would keep the old name alive, and reading routes/ would serve an
 * empty app with no hint why.
 */
export function resolveRoutesDir(projectPath: string, configured: unknown): RoutesDir {
  if (configured !== undefined) {
    if (typeof configured !== "string" || configured.trim() === "") {
      throw new Error("fast.config.ts routesDir must be a non-empty string.");
    }
    const dir = resolve(projectPath, configured);
    const name = relative(projectPath, dir).split(sep).join("/");
    if (name === "" || name.startsWith("..") || isAbsolute(name)) {
      throw new Error(
        `fast.config.ts routesDir must name a directory inside the app, not "${configured}".`,
      );
    }
    return { dir, name };
  }

  const dir = resolve(projectPath, DEFAULT_ROUTES_DIR);
  if (!existsSync(dir) && existsSync(resolve(projectPath, "pages"))) {
    throw new Error(PAGES_ONLY_MESSAGE);
  }
  return { dir, name: DEFAULT_ROUTES_DIR };
}

export const PAGES_IGNORED_HINT =
  "pages/ is ignored; Fast reads routes/ (set routesDir to change it)";

/**
 * The dev hint for an app with both pages/ and routes/ on the default: routes/
 * wins, and a pages/ left over from before PRD-97 would otherwise sit there
 * looking live.
 */
export function pagesIgnoredHint(projectPath: string, configured: unknown): string | null {
  if (configured !== undefined) return null;
  const both =
    existsSync(resolve(projectPath, DEFAULT_ROUTES_DIR)) &&
    existsSync(resolve(projectPath, "pages"));
  return both ? PAGES_IGNORED_HINT : null;
}

/**
 * The default export of the app's fast.config.ts, validated (PRD-126); undefined when it has
 * none. A file that throws rejects with its own error, an invalid one with an error
 * `isInvalidConfig()` recognises, so a caller can warn on the first and stop on the second.
 */
export async function loadFastConfig(
  projectPath: string,
): Promise<Record<string, unknown> | undefined> {
  // Imported here: config.ts imports this module for resolveRoutesDir.
  const { validateFastConfig } = await import("./config");
  // A compiled binary carries the config it was built with (PRD-152).
  const { embeddedApp } = await import("./embedded-app");
  const embedded = embeddedApp();
  if (embedded !== null) {
    return embedded.config === undefined
      ? undefined
      : validateFastConfig(embedded.config, projectPath);
  }
  const path = resolve(projectPath, "fast.config.ts");
  if (!existsSync(path)) return undefined;
  const mod = (await import(`${path}?update=${Date.now()}`)) as { default?: unknown };
  return validateFastConfig(mod.default, projectPath);
}
