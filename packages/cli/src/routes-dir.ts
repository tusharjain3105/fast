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

export class RoutesDirError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoutesDirError";
  }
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
      throw new RoutesDirError("fast.config.ts routesDir must be a non-empty string.");
    }
    const dir = resolve(projectPath, configured);
    const name = relative(projectPath, dir).split(sep).join("/");
    if (name === "" || name.startsWith("..") || isAbsolute(name)) {
      throw new RoutesDirError(
        `fast.config.ts routesDir must name a directory inside the app, not "${configured}".`,
      );
    }
    return { dir, name };
  }

  const dir = resolve(projectPath, DEFAULT_ROUTES_DIR);
  if (!existsSync(dir) && existsSync(resolve(projectPath, "pages"))) {
    throw new RoutesDirError(PAGES_ONLY_MESSAGE);
  }
  return { dir, name: DEFAULT_ROUTES_DIR };
}

/** The default export of the app's fast.config.ts, or undefined when it has none. */
export async function loadFastConfig(
  projectPath: string,
): Promise<Record<string, unknown> | undefined> {
  const path = resolve(projectPath, "fast.config.ts");
  if (!existsSync(path)) return undefined;
  const mod = (await import(`${path}?update=${Date.now()}`)) as { default?: unknown };
  const config = mod.default;
  return typeof config === "object" && config !== null
    ? (config as Record<string, unknown>)
    : undefined;
}
