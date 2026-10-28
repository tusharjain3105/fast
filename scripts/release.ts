// bun run release <patch|minor|major> [--dry-run]
//
// Bumps every package together, turns CHANGELOG.md's "## Unreleased" into the
// release, commits, tags, and packs tarballs into $FAST_HOME/releases (default
// ~/.fast). Never pushes. --dry-run writes nothing and prints the changelog diff.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { type BumpKind, fastHome, isolatedGitEnv, runRelease } from "../packages/cli/src/releases";
import { bundleStarters } from "../packages/create-fast/starters";

const kinds: BumpKind[] = ["patch", "minor", "major"];
const kind = process.argv[2] as BumpKind | undefined;
const dryRun = process.argv.includes("--dry-run");

if (kind === undefined || !kinds.includes(kind)) {
  console.error("Usage: bun run release <patch|minor|major> [--dry-run]");
  process.exit(1);
}

function changelogDiff(current: string, next: string): string {
  const dir = mkdtempSync(join(tmpdir(), "fast-changelog-"));
  try {
    // a/ and b/ inside a temp dir, so the diff header names CHANGELOG.md and not the temp path.
    for (const side of ["a", "b"]) mkdirSync(join(dir, side));
    writeFileSync(
      join(dir, "a", "CHANGELOG.md"),
      existsSync(current) ? readFileSync(current, "utf8") : "",
    );
    writeFileSync(join(dir, "b", "CHANGELOG.md"), next);
    const diff = Bun.spawnSync(
      [
        "git",
        "diff",
        "--no-index",
        "--no-color",
        "--no-prefix",
        "a/CHANGELOG.md",
        "b/CHANGELOG.md",
      ],
      { cwd: dir, env: isolatedGitEnv() },
    );
    return diff.stdout.toString().trimEnd();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const repoRoot = resolve(import.meta.dir, "..");

try {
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
  if (dryRun) {
    console.log(`  CHANGELOG.md would change like this:\n`);
    console.log(changelogDiff(resolve(repoRoot, "CHANGELOG.md"), plan.changelog));
  } else {
    console.log(`  Tarballs: ${resolve(fastHome(), "releases", plan.version)}`);
    console.log(`  Tagged v${plan.version} locally. Push with: git push --follow-tags`);
  }
  const synced = readFileSync(
    resolve(import.meta.dir, "..", "packages", "create-fast", "templates", ".synced-version"),
    "utf8",
  ).trim();
  if (plan.templatesCarried) {
    console.log(
      `  create-fast templates carried forward to v${plan.version}: nothing they teach changed.`,
    );
  } else if (synced !== plan.version) {
    console.log(
      `  create-fast templates are synced for v${synced}. Run /sync-create-fast to bring them to v${plan.version}.`,
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
