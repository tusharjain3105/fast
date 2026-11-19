// PRD-159 FR3: which patch release, if any, a server should swap to. Pure: the feed, the
// versions installed and running, and what security.autoPatch allows.

import type { Advisory, AdvisoryFeed, AdvisoryPatch, AdvisorySeverity } from "./feed";

/** The packages a swap can replace: the ones `fast start` itself runs. */
export const PATCHABLE_PACKAGES: readonly string[] = ["@fast/core", "@fast/cli", "@fast/compiler"];

export interface PatchSelectionInput {
  feed: AdvisoryFeed;
  /** Package name to its installed version, e.g. `{ "@fast/core": "0.2.3" }`. */
  installed: Readonly<Record<string, string>>;
  /** Package name to the patch version running now, when one is. */
  running?: Readonly<Record<string, string>>;
  /** Severities whose advisories may swap code (security.autoPatch with `code: true`). */
  codeSeverities: ReadonlySet<AdvisorySeverity>;
  /** `name@version` pairs that failed a swap: never tried again. */
  bad?: ReadonlySet<string>;
}

export interface PatchChoice {
  advisory: Advisory;
  patch: AdvisoryPatch;
  /** The installed version the patch replaces. */
  from: string;
}

function majorMinor(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

/**
 * The newest patch release an advisory asks for that this server may move to: the advisory
 * affects an installed version, its severity may swap code, it is not `rebuild`, the patch is
 * for a package `fast start` runs, in the installed major.minor, at or past the advisory's fix,
 * and newer than both the installed and the running version. Null when there is none.
 */
export function selectPatch(input: PatchSelectionInput): PatchChoice | null {
  let best: PatchChoice | null = null;
  for (const advisory of input.feed.advisories) {
    const patch = advisory.patch;
    if (patch === undefined || advisory.rebuild === true) continue;
    if (!input.codeSeverities.has(advisory.severity)) continue;
    const affected = input.installed[advisory.package];
    if (affected === undefined || !Bun.semver.satisfies(affected, advisory.affected)) continue;
    if (!PATCHABLE_PACKAGES.includes(patch.name)) continue;
    const from = input.installed[patch.name];
    if (from === undefined) continue;
    if (!Object.is(majorMinor(patch.version), majorMinor(from))) continue;
    if (Bun.semver.order(patch.version, from) <= 0) continue;
    if (Bun.semver.order(patch.version, advisory.fixed) < 0) continue;
    const running = input.running?.[patch.name];
    if (running !== undefined && Bun.semver.order(patch.version, running) <= 0) continue;
    if (input.bad?.has(`${patch.name}@${patch.version}`) === true) continue;
    if (best === null || Bun.semver.order(patch.version, best.patch.version) > 0) {
      best = { advisory, patch, from };
    }
  }
  return best;
}
