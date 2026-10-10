// bun run release <patch|minor|major> [--dry-run]
//
// Bumps every package together, writes CHANGELOG.md, commits, tags, and packs
// tarballs into $FAST_HOME/releases (default ~/.fast). Never pushes.
import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

import { type BumpKind, fastHome, runRelease } from "../packages/cli/src/releases";
import { bundleStarters } from "../packages/create-fast/starters";

const kinds: BumpKind[] = ["patch", "minor", "major"];
const kind = process.argv[2] as BumpKind | undefined;
const dryRun = process.argv.includes("--dry-run");

if (kind === undefined || !kinds.includes(kind)) {
  console.error("Usage: bun run release <patch|minor|major> [--dry-run]");
  process.exit(1);
}

try {
  const repoRoot = resolve(import.meta.dir, "..");
  const bundle = resolve(repoRoot, "packages", "create-fast", "starters");
  const plan = await runRelease({
    repoRoot,
    kind,
    dryRun,
    beforePack: async () => {
      await bundleStarters(resolve(repoRoot, "apps", "starters"), bundle);
    },
  }).finally(() => rmSync(bundle, { recursive: true, force: true }));
  const since = plan.previousTag ?? "the first commit";
  console.log(`${dryRun ? "Would release" : "Released"} v${plan.version}`);
  console.log(`  ${plan.packages.length} packages, ${plan.commits.length} commits since ${since}`);
  if (!dryRun) {
    console.log(`  Tarballs: ${resolve(fastHome(), "releases", plan.version)}`);
    console.log(`  Tagged v${plan.version} locally. Push with: git push --follow-tags`);
  }
  const synced = readFileSync(
    resolve(import.meta.dir, "..", "packages", "create-fast", "templates", ".synced-version"),
    "utf8",
  ).trim();
  if (plan.templatesCarried) {
    console.log(`  create-fast templates carried forward to v${plan.version}: nothing they teach changed.`);
  } else if (synced !== plan.version) {
    console.log(
      `  create-fast templates are synced for v${synced}. Run /sync-create-fast to bring them to v${plan.version}.`,
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
