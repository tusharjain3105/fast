// PRD-129 FR2: env.ts at the app root, loaded and checked before any route. The app's
// defineEnv() call records what it found (in defer mode it does not throw), and this module
// turns that into one listing: for the terminal, the dev overlay and the exit code.

import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  _envState,
  type EnvDefinition,
  type EnvMode,
  formatEnvIssues,
  isClientIssue,
  isEnvError,
} from "../../core/src/env";
import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";

export const ENV_FILE = "env.ts";

export interface AppEnv {
  /** The listing to show; null when the environment is valid. */
  problem: string | null;
  definition: EnvDefinition;
  /** Validated values of the client keys: what the client build inlines. */
  client: Record<string, unknown>;
  /** Every server key's name. Never a value. */
  serverKeys: string[];
}

/** The app's env.ts, or null when it has none: then nothing is checked or inlined. */
export function envFilePath(projectPath: string): string | null {
  const path = join(projectPath, ENV_FILE);
  return existsSync(path) ? path : null;
}

/** True for a .env file Bun loads at the app root. `.env.example` documents and is not one. */
export function isDotenvFile(path: string): boolean {
  return /^\.env(\.[\w-]+)?$/.test(path) && path !== ".env.example";
}

function describeFailure(error: unknown): string {
  if (isEnvError(error)) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  return `${ENV_FILE} failed to load: ${message}`;
}

/**
 * What the last defineEnv() call recorded, as an AppEnv. Null when none ran. `clientOnly`
 * counts only the client keys' problems, as `fast build` does.
 */
export function recordedEnv(clientOnly = false): AppEnv | null {
  const last = _envState().last;
  if (last === undefined) return null;
  const { definition, values } = last;
  const issues = clientOnly
    ? last.issues.filter((issue) => isClientIssue(definition, issue))
    : last.issues;
  const clientKeys = Object.keys(definition.client ?? {});
  const client: Record<string, unknown> = {};
  for (const key of clientKeys) client[key] = values[key];
  return {
    problem: issues.length === 0 ? null : formatEnvIssues(issues),
    definition,
    client,
    serverKeys: Object.keys(definition.server ?? {}),
  };
}

function emptyEnv(problem: string): AppEnv {
  return { problem, definition: {}, client: {}, serverKeys: [] };
}

/**
 * Imports env.ts with defineEnv() in `mode`, and answers what it found. `fresh` imports a
 * new copy, for a re-check after an edit; the routes' copy is evicted separately.
 * Null when the app has no env.ts.
 */
export async function loadAppEnv(
  projectPath: string,
  options: { mode?: EnvMode; fresh?: boolean } = {},
): Promise<AppEnv | null> {
  const path = envFilePath(projectPath);
  if (path === null) return null;
  const state = _envState();
  const previousMode = state.mode;
  state.mode = options.mode ?? "defer";
  delete state.last;
  try {
    await import(options.fresh === true ? `${path}?check=${Date.now()}` : path);
  } catch (error) {
    return emptyEnv(describeFailure(error));
  } finally {
    state.mode = previousMode;
  }
  return (
    recordedEnv(Object.is(options.mode, "client")) ??
    emptyEnv(`${ENV_FILE} must call defineEnv(): export const env = defineEnv({ server, client })`)
  );
}

/** The dev overlay for a bad environment, shown on every page until it is fixed. */
export function envOverlayScript(problem: string | null): string {
  if (problem === null) return "";
  const args = [
    "Environment variables",
    problem,
    "Fix .env or env.ts: the check runs again when either changes.",
  ]
    .map((value) => JSON.stringify(value).replace(/</g, "\\u003c"))
    .join(", ");
  return `<script${_INLINE_MARK}>window.__fastShowError&&window.__fastShowError(${args})</script>`;
}

/** What env.ts is in a client build: the client values, and nothing that reads a variable. */
export function envClientModule(client: Readonly<Record<string, unknown>>): string {
  const values = JSON.stringify(client).replace(/</g, "\\u003c");
  return `// env.ts in the browser: only its client keys (PRD-129).\nexport const env = Object.freeze(${values});\n`;
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

const EXTENSIONS = ["", ".ts", ".tsx", ".js", "/index.ts"];

/**
 * Tells whether an import specifier written in `fromFile` names env.ts: a relative path,
 * or an alias the app's tsconfig resolves (`~/env`).
 */
export function envModuleMatcher(
  envPath: string,
  fromFile: string,
): (specifier: string) => boolean {
  const target = realPath(envPath);
  const cache = new Map<string, boolean>();
  return (specifier) => {
    const known = cache.get(specifier);
    if (known !== undefined) return known;
    let matches = false;
    if (specifier.startsWith(".")) {
      const base = resolve(dirname(fromFile), specifier);
      matches = EXTENSIONS.some((extension) => {
        const candidate = `${base}${extension}`;
        return existsSync(candidate) && Object.is(realPath(candidate), target);
      });
    } else if (/(^|\/)env(\.ts)?$/.test(specifier)) {
      try {
        matches = Object.is(realPath(Bun.resolveSync(specifier, dirname(fromFile))), target);
      } catch {
        matches = false;
      }
    }
    cache.set(specifier, matches);
    return matches;
  };
}
