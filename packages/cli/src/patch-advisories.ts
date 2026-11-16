// PRD-159 FR5: what the advisory feed says about an app's own @fast/* versions, for `fast patch`,
// the drift lines `fast dev` prints, and Studio's status.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

import {
  type Advisory,
  type AdvisoryFeed,
  type AdvisoryKeySet,
  parseSignedFeed,
  verifyFeed,
} from "../../core/src/advisories/feed";

/** Each `@fast/*` package the app lists, at the version installed in its node_modules. */
export function readInstalledFast(projectPath: string): Record<string, string> {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(join(projectPath, "package.json"), "utf8"));
  } catch {
    return {};
  }
  const names = new Set<string>();
  for (const field of ["dependencies", "devDependencies"]) {
    const deps = manifest[field];
    if (typeof deps !== "object" || deps === null) continue;
    for (const name of Object.keys(deps)) if (name.startsWith("@fast/")) names.add(name);
  }
  const installed: Record<string, string> = {};
  for (const name of names) {
    const version = installedVersion(projectPath, name);
    if (version !== null) installed[name] = version;
  }
  return installed;
}

function installedVersion(projectPath: string, name: string): string | null {
  let dir = resolve(projectPath);
  for (;;) {
    const file = join(dir, "node_modules", name, "package.json");
    if (existsSync(file)) {
      try {
        const version = (JSON.parse(readFileSync(file, "utf8")) as { version?: unknown }).version;
        return typeof version === "string" ? version : null;
      } catch {
        return null;
      }
    }
    const parent = dirname(dir);
    if (Object.is(parent, dir)) return null;
    dir = parent;
  }
}

export interface Affecting {
  advisory: Advisory;
  /** The installed version of the advisory's package. */
  version: string;
}

/** The advisories whose affected range holds an installed version that has not the fix. */
export function affectingAdvisories(
  feed: AdvisoryFeed | null,
  installed: Readonly<Record<string, string>>,
): Affecting[] {
  if (feed === null) return [];
  const out: Affecting[] = [];
  for (const advisory of feed.advisories) {
    const version = installed[advisory.package];
    if (version === undefined) continue;
    if (Bun.semver.order(version, advisory.fixed) >= 0) continue;
    if (!Bun.semver.satisfies(version, advisory.affected)) continue;
    out.push({ advisory, version });
  }
  return out;
}

function majorMinor(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

export interface PatchPlan {
  /** The version every listed @fast/* package moves to; null when none can. */
  target: string | null;
  /** The advisories the target fixes. */
  fixes: Affecting[];
  /** Those it cannot: their fix is in another major.minor. */
  blocked: { affecting: Affecting; reason: string }[];
}

/**
 * The lowest patch release that fixes every advisory it can: the highest `fixed` among those in
 * the installed major.minor. Fast's packages are released together and `@fast/cli` depends on
 * its exact `@fast/core`, so every listed package moves to it. Never another minor or major.
 */
export function planPatch(
  affecting: readonly Affecting[],
  installed: Readonly<Record<string, string>>,
): PatchPlan {
  const versions = new Set(Object.values(installed).map(majorMinor));
  const line = versions.size === 1 ? [...versions][0] : undefined;
  const fixes: Affecting[] = [];
  const blocked: PatchPlan["blocked"] = [];
  for (const entry of affecting) {
    if (line === undefined) {
      blocked.push({ affecting: entry, reason: "the @fast/* packages are on different minors" });
    } else if (!Object.is(majorMinor(entry.advisory.fixed), line)) {
      blocked.push({
        affecting: entry,
        reason: `fixed in ${entry.advisory.fixed}, outside ${line}.x: upgrade to it yourself`,
      });
    } else {
      fixes.push(entry);
    }
  }
  let target: string | null = null;
  for (const entry of fixes) {
    if (target === null || Bun.semver.order(entry.advisory.fixed, target) > 0) {
      target = entry.advisory.fixed;
    }
  }
  return { target, fixes, blocked };
}

/** `.fast/patches`, or FAST_PATCH_DIR: where autopatch kept patch releases. Read only. */
export function patchesFolder(
  projectPath: string,
  env: Record<string, string | undefined>,
): string {
  const configured = env.FAST_PATCH_DIR;
  if (configured === undefined || configured === "") return join(projectPath, ".fast", "patches");
  return isAbsolute(configured) ? configured : resolve(projectPath, configured);
}

/** Patch releases autopatch applied that are newer than what the lockfile installs. */
export function patchesAhead(
  folder: string,
  installed: Readonly<Record<string, string>>,
): { name: string; version: string; installed: string }[] {
  let versions: string[];
  try {
    versions = readdirSync(folder).filter((entry) => /^\d+\.\d+\.\d+$/.test(entry));
  } catch {
    return [];
  }
  const ahead: { name: string; version: string; installed: string }[] = [];
  for (const version of versions) {
    for (const [name, current] of Object.entries(installed)) {
      if (!existsSync(join(folder, version, name.replace(/^@fast\//, "")))) continue;
      if (Bun.semver.order(version, current) > 0) ahead.push({ name, version, installed: current });
    }
  }
  return ahead;
}

/** The lines `fast dev` prints once each and Studio shows: advisories and drift. */
export function driftWarnings(
  feed: AdvisoryFeed | null,
  installed: Readonly<Record<string, string>>,
  patches: string,
): string[] {
  const lines: string[] = [];
  for (const { advisory, version } of affectingAdvisories(feed, installed)) {
    lines.push(
      `${advisory.package} ${version} has a ${advisory.severity} advisory (${advisory.id}); run fast patch`,
    );
  }
  for (const entry of patchesAhead(patches, installed)) {
    lines.push(
      `production ran a patched ${entry.name} ${entry.version} that the lockfile lacks (installs ${entry.installed}); run fast patch to make it permanent`,
    );
  }
  return lines;
}

/**
 * The feed in `.fast/cache/advisories.json`, verified against the key set; null when there is
 * none or it does not verify. For readers that do not fetch (Studio): the dev or production
 * server keeps the cache current.
 */
export async function readCachedFeed(
  projectPath: string,
  keySet: AdvisoryKeySet,
): Promise<AdvisoryFeed | null> {
  let cache: { feed?: unknown; highWater?: { sequence?: unknown } };
  try {
    cache = JSON.parse(
      readFileSync(join(projectPath, ".fast", "cache", "advisories.json"), "utf8"),
    );
  } catch {
    return null;
  }
  const signed = parseSignedFeed(JSON.stringify(cache.feed ?? null));
  if (signed === null) return null;
  const result = await verifyFeed(signed, {
    keySet,
    now: Date.now(),
    highWater: { sequence: 0, revoked: [] },
    allowExpired: true,
  });
  return result.ok ? result.feed : null;
}
