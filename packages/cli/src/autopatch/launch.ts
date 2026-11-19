// PRD-159 FR3: whether `fast start` runs as a supervisor (autopatch/supervisor.ts), and with what.
// Only when some advisory could swap code: `security.autoPatch` lets a severity act with
// `code: true`, the feed is not off, and keys are pinned. Otherwise `fast start` is one process,
// as it always was.

import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

import type { AdvisorySeverity } from "../../../core/src/advisories/feed";
import { advisoryKeySet } from "../../../core/src/advisories/keys";
import { ADVISORY_FEED_ENV, feedSourceFrom } from "../../../core/src/advisories/loader";
import { embeddedApp } from "../embedded-app";
import { readAutoPatch } from "../security-config";
import { securePatchDir } from "./patch-store";
import type { InstalledFast } from "./supervisor";

export const PATCH_DIR_ENV = "FAST_PATCH_DIR";
export const REGISTRY_ENV = "FAST_NPM_REGISTRY";
/** For a mirror's feed only (FAST_ADVISORY_FEED set): how often to check it, at least 1 s. */
export const INTERVAL_ENV = "FAST_ADVISORY_INTERVAL_MS";

/** The severities whose advisories may swap code under `security.autoPatch`. */
export function codeSeverities(security: unknown): Set<AdvisorySeverity> {
  const settings = readAutoPatch(security);
  if (!settings.code) return new Set();
  return new Set(
    (["critical", "high", "medium", "low"] as const).filter((severity) => settings[severity]),
  );
}

/**
 * `.fast/patches`, or FAST_PATCH_DIR, when it is a safe folder (securePatchDir); otherwise a
 * folder of this user's under the temp dir, the same one each start when it checks out, a fresh
 * mkdtemp one when it does not (someone else made it, or it is a link).
 */
export function patchRoot(projectPath: string, env: Record<string, string | undefined>): string {
  const configured = env[PATCH_DIR_ENV];
  const preferred =
    configured === undefined || configured === ""
      ? join(projectPath, ".fast", "patches")
      : isAbsolute(configured)
        ? configured
        : resolve(projectPath, configured);
  if (securePatchDir(preferred)) return preferred;
  const uid = process.getuid?.() ?? "user";
  const stable = join(tmpdir(), `fast-patches-${uid}-${Bun.hash(projectPath).toString(16)}`);
  if (securePatchDir(stable)) return stable;
  return mkdtempSync(join(tmpdir(), `fast-patches-${uid}-`));
}

function installedPackage(name: string, dir: string): InstalledFast | null {
  try {
    const root = realpathSync(dir);
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
    if (typeof manifest.version !== "string") return null;
    return { name, root, manifest, version: manifest.version };
  } catch {
    return null;
  }
}

export interface LaunchInput {
  projectPath: string;
  config: Record<string, unknown> | undefined;
  port: number;
  packageDirs: Record<string, string>;
  log: (line: string) => void;
}

/** Runs the supervisor and never returns when one is wanted; returns at once otherwise. */
export async function startSupervisorIfWanted(input: LaunchInput): Promise<void> {
  if (embeddedApp() !== null) return;
  const severities = codeSeverities((input.config as { security?: unknown } | undefined)?.security);
  if (severities.size === 0) return;
  const feedEnv = process.env[ADVISORY_FEED_ENV];
  const source = feedSourceFrom(feedEnv, input.projectPath);
  if (source.kind === "off") return;
  const keySet = advisoryKeySet();
  if (Object.keys(keySet.keys).length === 0) return;

  const installed: Record<string, InstalledFast> = {};
  for (const [name, dir] of Object.entries(input.packageDirs)) {
    const pkg = installedPackage(name, dir);
    if (pkg !== null) installed[name] = pkg;
  }
  const interval = Number(process.env[INTERVAL_ENV] ?? "");
  const { runSupervisor } = await import("./supervisor");
  await runSupervisor({
    projectPath: input.projectPath,
    port: input.port,
    workerCommand: {
      preload: join(import.meta.dir, "overlay-preload.ts"),
      entry: Bun.main,
      args: process.argv.slice(2),
    },
    installed,
    codeSeverities: severities,
    source,
    keySet,
    patchRoot: patchRoot(input.projectPath, process.env),
    registry: process.env[REGISTRY_ENV] || undefined,
    intervalMs:
      feedEnv !== undefined && feedEnv !== "" && Number.isFinite(interval) && interval >= 1000
        ? interval
        : undefined,
    log: input.log,
  });
}
