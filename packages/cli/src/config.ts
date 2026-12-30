// PRD-126: the one validator for fast.config.ts, built from CONFIG_KEYS, and the resolved
// view `fast config` prints. The per-key readers keep their checks and messages; the
// validator runs them at load so a bad value stops every command the same way.

import { CONFIG_KEYS, type ConfigKeyInfo, type ConfigValueKind } from "../../core/src/config/keys";
import { DEFAULT_CACHE_MAX_ENTRIES } from "../../core/src/ssr/isr";
import { APP_VALUE_CHECKS } from "./app-manifest";
import { readConstantRoutes } from "./constant-routes";
import { constantStateEnabled } from "./dev-config";
import { readHealthPath } from "./health";
import { readIconScale, readIconSets } from "./icon-config";
import { checkPreferences, preferencesForDisplay } from "./preferences-config";
import { compileProxyTrust } from "./proxy-resolution";
import { readMemoryLimits, resolvePublicDir } from "./public-dir";
import { readCacheConfig, readFillOrigin } from "./render-modes";
import { editDistance } from "./route-export-warnings";
import { resolveRoutesDir } from "./routes-dir";
import { SECURITY_VALUE_CHECKS } from "./security-config";
import { checkSeoImage } from "./seo-config";
import { resolveSsrTemplates } from "./ssr-templates-config";
import { readTitleConfig } from "./title-config";
import { checkValidationValue } from "./validation-check";

// Widened from the literal list, so an entry without a default reads as undefined.
const KEYS: readonly ConfigKeyInfo[] = CONFIG_KEYS;

const INVALID_CONFIG = "FastConfigError";

type Check = (value: unknown, projectPath: string) => void;

// The checks that predate the validator. They own their key's type check, and their messages.
const OWN_CHECKS: Record<string, Check> = {
  title: (title) => readTitleConfig({ title }),
  titleTemplate: (titleTemplate) => readTitleConfig({ titleTemplate }),
  publicDir: (dir, projectPath) => resolvePublicDir(projectPath, dir),
  routesDir: (dir, projectPath) => resolveRoutesDir(projectPath, dir),
  publicMaxMemoryBytes: (limits) => readMemoryLimits(limits),
  cache: (cache) => readCacheConfig(cache, DEFAULT_CACHE_MAX_ENTRIES),
  server: (server) => {
    readFillOrigin(server);
    constantStateEnabled({ server });
    readConstantRoutes(server);
  },
  "server.trustProxy": (value) => compileProxyTrust(value),
  "server.health": (health) => readHealthPath({ health }),
  "ssr.templates": (templates) => resolveSsrTemplates({ ssr: { templates } }, {}),
  "icons.sets": (sets) => readIconSets(sets),
  "icons.scale": (scale) => readIconScale(scale),
  validation: (validation) => checkValidationValue(validation),
  preferences: (preferences) => checkPreferences(preferences),
  "seo.image": (image) => checkSeoImage(image),
  ...APP_VALUE_CHECKS,
};

// A value as `fast config` shows it, where JSON would drop a function or a RegExp.
const DISPLAY: Record<string, (value: unknown) => unknown> = {
  preferences: preferencesForDisplay,
};

function invalid(message: string): Error {
  const error = new Error(message);
  error.name = INVALID_CONFIG;
  return error;
}

/** True for the error a config that loaded but does not validate throws. */
export function isInvalidConfig(error: unknown): boolean {
  return error instanceof Error && Object.is(error.name, INVALID_CONFIG);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parentOf(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(0, dot);
}

function leafOf(path: string): string {
  return path.slice(path.lastIndexOf(".") + 1);
}

function hasFields(path: string): boolean {
  return KEYS.some((entry) => entry.path.startsWith(`${path}.`));
}

function valueAt(config: Record<string, unknown> | undefined, path: string): unknown {
  let value: unknown = config;
  for (const part of path.split(".")) {
    if (!isPlainObject(value)) return undefined;
    value = value[part];
  }
  return value;
}

function shown(value: unknown): string {
  if (typeof value === "function") return "a function";
  if (typeof value === "string" || typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function suggestionFor(parent: string, key: string): string | undefined {
  const lower = key.toLowerCase();
  let best: { path: string; distance: number } | undefined;
  for (const entry of KEYS) {
    if (parentOf(entry.path) !== parent) continue;
    const distance = editDistance(lower, leafOf(entry.path).toLowerCase());
    if (distance <= 2 && (best === undefined || distance < best.distance)) {
      best = { path: entry.path, distance };
    }
  }
  if (best !== undefined) return best.path;
  // A field written outside its block: `templates` for `ssr.templates`.
  return KEYS.find((entry) => leafOf(entry.path).toLowerCase() === lower)?.path;
}

function refuseUnknownKeys(object: Record<string, unknown>, parent: string): void {
  for (const key of Object.keys(object)) {
    const path = parent === "" ? key : `${parent}.${key}`;
    const known = KEYS.some((entry) => entry.path === path);
    if (!known) {
      const suggestion = suggestionFor(parent, key);
      const hint =
        suggestion === undefined
          ? `Known keys: ${KEYS.filter((entry) => parentOf(entry.path) === parent)
              .map((entry) => entry.path)
              .join(", ")}.`
          : `Did you mean "${suggestion}"?`;
      throw invalid(`fast.config.ts: unknown key "${path}". ${hint}`);
    }
    const value = object[key];
    if (isPlainObject(value) && hasFields(path)) refuseUnknownKeys(value, path);
  }
}

function acceptsValue(kind: ConfigValueKind, value: unknown): boolean {
  if (kind === "object") return isPlainObject(value);
  if (kind === "array") return Array.isArray(value);
  if (kind === "false") return Object.is(value, false);
  if (kind === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === kind;
}

function expected(accepts: readonly ConfigValueKind[]): string {
  const words = accepts.flatMap((kind) => {
    if (kind === "boolean") return ["true", "false"];
    if (kind === "false") return ["false"];
    if (kind === "object" || kind === "array") return [`an ${kind}`];
    return [`a ${kind}`];
  });
  return words.length === 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} or ${words.at(-1) ?? ""}`;
}

function expectedValues(entry: ConfigKeyInfo): string {
  const words = [
    ...(entry.oneOf ?? []).map((value) => JSON.stringify(value)),
    ...(entry.accepts.includes("false") ? ["false"] : []),
  ];
  return `${words.slice(0, -1).join(", ")} or ${words.at(-1) ?? ""}`;
}

function checkKey(entry: ConfigKeyInfo, value: unknown, projectPath: string): void {
  const own = OWN_CHECKS[entry.path];
  if (own === undefined) {
    if (!entry.accepts.some((kind) => acceptsValue(kind, value))) {
      throw invalid(
        `fast.config.ts: ${entry.path} must be ${expected(entry.accepts)}, not ${shown(value)}.`,
      );
    }
    if (typeof value === "string" && entry.oneOf !== undefined && !entry.oneOf.includes(value)) {
      throw invalid(
        `fast.config.ts: ${entry.path} must be ${expectedValues(entry)}, not ${shown(value)}.`,
      );
    }
    try {
      SECURITY_VALUE_CHECKS[entry.path]?.(value);
    } catch (e) {
      throw invalid(e instanceof Error ? e.message : String(e));
    }
    return;
  }
  try {
    own(value, projectPath);
  } catch (e) {
    throw invalid(e instanceof Error ? e.message : String(e));
  }
}

/**
 * The default export of fast.config.ts, checked against every listed key: an unknown key at
 * any depth, then each value's type. Throws an error `isInvalidConfig()` recognises.
 * Undefined when the file exports no default.
 */
export function validateFastConfig(
  config: unknown,
  projectPath: string,
): Record<string, unknown> | undefined {
  if (config === undefined) return undefined;
  if (!isPlainObject(config)) {
    throw invalid(`fast.config.ts must export an object as its default, not ${shown(config)}.`);
  }
  refuseUnknownKeys(config, "");
  for (const entry of KEYS) {
    const value = valueAt(config, entry.path);
    if (value !== undefined) checkKey(entry, value, projectPath);
  }
  return config;
}

export interface ConfigRow {
  key: string;
  /** Undefined for a key whose default is "none". */
  value: unknown;
  source: "file" | "default";
}

/**
 * One row per leaf key, in the list's order. A block the file sets to a single value
 * (`studio: false`, `publicMaxMemoryBytes: 1024`) is one row in place of its fields.
 */
export function resolvedConfigRows(config: Record<string, unknown> | undefined): ConfigRow[] {
  const rows: ConfigRow[] = [];
  const collapsed: string[] = [];
  for (const entry of KEYS) {
    if (collapsed.some((block) => entry.path.startsWith(`${block}.`))) continue;
    const value = valueAt(config, entry.path);
    if (hasFields(entry.path)) {
      if (value !== undefined && !isPlainObject(value)) {
        rows.push({ key: entry.path, value, source: "file" });
        collapsed.push(entry.path);
      }
      continue;
    }
    rows.push(
      value === undefined
        ? { key: entry.path, value: entry.defaultValue, source: "default" }
        : { key: entry.path, value: DISPLAY[entry.path]?.(value) ?? value, source: "file" },
    );
  }
  return rows;
}

/** The config with every default filled in, as `fast config --json` prints it. */
export function resolvedConfig(
  config: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const row of resolvedConfigRows(config)) {
    if (row.value === undefined) continue;
    const parts = row.key.split(".");
    let target = resolved;
    for (const part of parts.slice(0, -1)) {
      if (!isPlainObject(target[part])) target[part] = {};
      target = target[part] as Record<string, unknown>;
    }
    target[parts.at(-1) ?? ""] = row.value;
  }
  return resolved;
}

/** `fast config`'s table: key, value and source, in aligned columns. */
export function formatConfigRows(rows: ConfigRow[]): string {
  const cells = rows.map((row) => {
    const entry = KEYS.find((candidate) => candidate.path === row.key);
    const value =
      row.value === undefined ? (entry?.defaultText ?? "none") : JSON.stringify(row.value);
    return [row.key, value, row.source === "file" ? "fast.config.ts" : "default"] as const;
  });
  const keyWidth = Math.max(...cells.map(([key]) => key.length)) + 2;
  const valueWidth = Math.max(...cells.map(([, value]) => value.length)) + 2;
  return cells
    .map(([key, value, source]) => `${key.padEnd(keyWidth)}${value.padEnd(valueWidth)}${source}`)
    .join("\n");
}
