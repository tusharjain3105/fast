// Whether server modules compile their markup to string templates
// (@fast/compiler's SSR target). On unless fast.config.ts sets
// `ssr: { templates: false }`; FAST_SSR_TEMPLATES ("0"/"false", "1"/"true")
// overrides the config either way.
//
// `fast build` decides it and records the choice beside the build, so
// `fast start` serves what was built and checked.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const FLAG_FILE = "ssr.json";

type Warn = (message: string) => void;

function ignore(): void {}

// Unset or empty means no override. Anything else unrecognised is ignored, and
// said out loud: a typo should not silently leave templates on.
function envOverride(value: string | undefined, warn: Warn): boolean | undefined {
  if (value === undefined || value === "") return undefined;
  if (value === "0" || value === "false") return false;
  if (value === "1" || value === "true") return true;
  warn(`FAST_SSR_TEMPLATES="${value}" is not one of 0, false, 1, true; ignoring it.`);
  return undefined;
}

function fromConfig(config: Record<string, unknown> | undefined): boolean {
  const ssr = config?.ssr;
  if (typeof ssr !== "object" || ssr === null) return true;
  const templates = (ssr as Record<string, unknown>).templates;
  if (templates === undefined) return true;
  if (typeof templates !== "boolean") {
    throw new Error(
      `fast.config.ts: ssr.templates must be true or false, got ${typeof templates}.`,
    );
  }
  return templates;
}

export function resolveSsrTemplates(
  config: Record<string, unknown> | undefined,
  env: Record<string, string | undefined>,
  warn: Warn = ignore,
): boolean {
  return envOverride(env.FAST_SSR_TEMPLATES, warn) ?? fromConfig(config);
}

/** What `fast start` serves with: the environment, then the build's choice, then the config. */
export function resolveStartSsrTemplates(
  outDir: string,
  config: Record<string, unknown> | undefined,
  env: Record<string, string | undefined>,
  warn: Warn = ignore,
): boolean {
  const fromEnv = envOverride(env.FAST_SSR_TEMPLATES, warn);
  const built = readBuiltSsrTemplates(outDir);
  if (fromEnv !== undefined && built !== undefined && fromEnv !== built) {
    warn(
      `FAST_SSR_TEMPLATES turns templates ${fromEnv ? "on" : "off"}, but the build recorded ` +
        `templates ${built ? "on" : "off"}; serving with the environment's choice.`,
    );
  }
  return fromEnv ?? built ?? fromConfig(config);
}

/** Records the build's choice in its output directory (.fast/dist). */
export async function writeBuiltSsrTemplates(outDir: string, templates: boolean): Promise<void> {
  await Bun.write(join(outDir, FLAG_FILE), JSON.stringify({ templates }));
}

/** The choice a build recorded, or undefined for a build made before the switch existed. */
export function readBuiltSsrTemplates(outDir: string): boolean | undefined {
  const path = join(outDir, FLAG_FILE);
  if (!existsSync(path)) return undefined;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    const templates = (parsed as { templates?: unknown } | null)?.templates;
    return typeof templates === "boolean" ? templates : undefined;
  } catch {
    return undefined;
  }
}
