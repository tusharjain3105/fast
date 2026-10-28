// Local releases (PRD-61). Nothing here touches a registry or the network: a
// release is a version bump, a tag, and tarballs in $FAST_HOME/releases, and an
// app is "outdated" when a newer one of those exists.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type BumpKind = "patch" | "minor" | "major";

export interface Release {
  version: string;
  /** Package name to absolute tarball path. */
  tarballs: Record<string, string>;
}

export interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
}

export function fastHome(env: Record<string, string | undefined> = process.env): string {
  return env.FAST_HOME ?? join(homedir(), ".fast");
}

function parts(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

export function compareVersions(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function bumpVersion(version: string, kind: BumpKind): string {
  const [major = 0, minor = 0, patch = 0] = parts(version);
  if (kind === "major") return `${major + 1}.0.0`;
  if (kind === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function readReleaseFile(path: string): Release | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Release>;
    if (typeof parsed.version !== "string" || typeof parsed.tarballs !== "object") return null;
    return { version: parsed.version, tarballs: parsed.tarballs ?? {} };
  } catch {
    // Missing or half-written: the caller treats it as no release, which only
    // costs a notice rather than a failed command.
    return null;
  }
}

export function readLatestRelease(home: string = fastHome()): Release | null {
  return readReleaseFile(join(home, "releases", "latest.json"));
}

export function readRelease(home: string, version: string): Release | null {
  return readReleaseFile(join(home, "releases", version, "release.json"));
}

// Long-running and release-shaped commands only: a notice on every `fast db:seed`
// would be noise, and these are the ones that decide what an app ships with.
const CHECKED_COMMANDS = new Set(["dev", "build", "start"]);

export function shouldCheckForUpdate(command: string | undefined): boolean {
  return command !== undefined && CHECKED_COMMANDS.has(command);
}

export function updateNotice(current: string, latest: Release | null): string | null {
  if (latest === null || compareVersions(latest.version, current) <= 0) return null;
  return `Fast v${latest.version} is available (you have v${current}). Run "bunx fast upgrade" to update.`;
}

export type UpgradeResult =
  | { kind: "upgraded"; manifest: PackageManifest; changed: string[] }
  | { kind: "workspace" }
  | { kind: "missing"; packages: string[] };

function isFastPackage(name: string): boolean {
  return name.startsWith("@fast/");
}

export function upgradeManifest(manifest: PackageManifest, release: Release): UpgradeResult {
  const sections = ["dependencies", "devDependencies"] as const;
  const fast = sections.flatMap((section) =>
    Object.entries(manifest[section] ?? {})
      .filter(([name]) => isFastPackage(name))
      .map(([name, range]) => ({ section, name, range })),
  );
  if (fast.some((dep) => dep.range.startsWith("workspace:"))) return { kind: "workspace" };

  const missing = fast.filter((dep) => release.tarballs[dep.name] === undefined);
  if (missing.length > 0) return { kind: "missing", packages: missing.map((dep) => dep.name) };

  const next: PackageManifest = { ...manifest };
  const changed: string[] = [];
  for (const section of sections) {
    const deps = manifest[section];
    if (deps === undefined) continue;
    next[section] = Object.fromEntries(
      Object.entries(deps).map(([name, range]) => {
        const tarball = release.tarballs[name];
        if (!isFastPackage(name) || tarball === undefined) return [name, range];
        const target = `file:${tarball}`;
        if (!Object.is(target, range)) changed.push(name);
        return [name, target];
      }),
    );
  }
  return { kind: "upgraded", manifest: next, changed };
}

// ---------------------------------------------------------------------------
// Making a release
// ---------------------------------------------------------------------------

export interface ReleaseOptions {
  repoRoot: string;
  kind: BumpKind;
  home?: string;
  dryRun?: boolean;
  /** Runs after the release commit and tag, before packing: generated files that ship but are not committed. */
  beforePack?: () => Promise<void>;
}

export interface ReleasePlan {
  version: string;
  previousTag: string | null;
  commits: string[];
  packages: { dir: string; name: string }[];
  /** The templates were current for the previous version and nothing they teach has changed since. */
  templatesCarried: boolean;
  /** CHANGELOG.md as the release writes it; a dry run returns it without writing. */
  changelog: string;
}

// Variables that point git at a repository other than the one in `cwd`. Git sets
// them for hooks, so anything spawned from a pre-commit hook inherits them.
const REPO_LOCATING_GIT_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
];

/** process.env without the variables that would redirect git away from `cwd`. */
export function isolatedGitEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of REPO_LOCATING_GIT_VARS) delete env[name];
  return env;
}

async function sh(cmd: string[], cwd: string): Promise<string> {
  const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe", env: isolatedGitEnv() });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if ((await proc.exited) !== 0) throw new Error(`${cmd.join(" ")} failed: ${err.trim()}`);
  return out.trim();
}

function workspacePackages(repoRoot: string): { dir: string; name: string; version: string }[] {
  const packagesDir = join(repoRoot, "packages");
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, "package.json")),
    )
    .map((entry) => {
      const manifest = JSON.parse(
        readFileSync(join(packagesDir, entry.name, "package.json"), "utf8"),
      ) as { name: string; version: string };
      return { dir: entry.name, name: manifest.name, version: manifest.version };
    })
    .sort((a, b) => a.dir.localeCompare(b.dir));
}

async function planRelease(repoRoot: string, kind: BumpKind): Promise<ReleasePlan> {
  if ((await sh(["git", "status", "--porcelain"], repoRoot)) !== "") {
    throw new Error("Release needs a clean working tree. Commit or stash first.");
  }
  const branch = await sh(["git", "rev-parse", "--abbrev-ref", "HEAD"], repoRoot);
  if (branch !== "main") throw new Error(`Release runs from main, not ${branch}.`);

  const packages = workspacePackages(repoRoot);
  // Lockstep: the highest current version is the base, so a package that was
  // bumped by hand never ends up ahead of the release that includes it.
  const current =
    packages
      .map((pkg) => pkg.version)
      .sort(compareVersions)
      .at(-1) ?? "0.0.0";
  const tags = (await sh(["git", "tag", "-l", "v*", "--sort=-v:refname"], repoRoot))
    .split("\n")
    .filter(Boolean);
  const previousTag = tags[0] ?? null;
  const range = previousTag === null ? ["HEAD"] : [`${previousTag}..HEAD`];
  const commits = (await sh(["git", "log", "--format=%s", ...range], repoRoot))
    .split("\n")
    .filter((subject) => subject !== "" && !subject.startsWith("chore(release):"));

  const version = bumpVersion(current, kind);
  const changelogPath = join(repoRoot, "CHANGELOG.md");
  const existing = existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : "";
  const date = new Date().toISOString().slice(0, 10);
  return {
    version,
    previousTag,
    commits,
    packages: packages.map(({ dir, name }) => ({ dir, name })),
    templatesCarried: await templatesStillCurrent(repoRoot, current),
    changelog: nextChangelog(existing, version, date, commits),
  };
}

const SYNCED_VERSION = join("packages", "create-fast", "templates", ".synced-version");
// What the templates teach comes from these; the /sync-create-fast skill audits the same set.
// Tests and the release machinery itself never change what a template should show.
const TEMPLATE_SOURCES = [
  "packages/core",
  "packages/compiler",
  "packages/cli",
  "docs",
  ":(exclude,glob)packages/*/tests/**",
  ":(exclude)packages/cli/src/releases.ts",
  ":(exclude)packages/cli/src/upgrade.ts",
];

async function templatesStillCurrent(repoRoot: string, current: string): Promise<boolean> {
  const path = join(repoRoot, SYNCED_VERSION);
  if (!existsSync(path) || readFileSync(path, "utf8").trim() !== current) return false;
  const sync = await sh(["git", "log", "-1", "--format=%H", "--", SYNCED_VERSION], repoRoot);
  if (sync === "") return false;
  const since = await sh(
    ["git", "log", "--format=%s", `${sync}..HEAD`, "--", ...TEMPLATE_SOURCES],
    repoRoot,
  );
  // A release commit touches packages/*/package.json and nothing the templates teach.
  const changes = since
    .split("\n")
    .filter((subject) => subject !== "" && !subject.startsWith("chore(release):"));
  return changes.length === 0;
}

function writeVersion(repoRoot: string, dir: string, version: string): void {
  const path = join(repoRoot, "packages", dir, "package.json");
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  manifest.version = version;
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

const UNRELEASED = "## Unreleased";

/**
 * The changelog after releasing `version`: the curated "## Unreleased" section becomes the
 * release, its raw commit subjects go under it collapsed, and a fresh Unreleased opens above.
 */
export function nextChangelog(
  existing: string,
  version: string,
  date: string,
  commits: string[],
): string {
  const text = existing.replaceAll("\r\n", "\n");
  // The preamble is everything above the first section, so it stays on top however many
  // lines it has, instead of only the "# Changelog" header being recognised.
  const firstSection = text.search(/^## /m);
  const preamble = firstSection === -1 ? text : text.slice(0, firstSection);
  let sections = firstSection === -1 ? "" : text.slice(firstSection);

  let curated = "";
  const heading = /^## Unreleased[^\S\n]*$/m.exec(sections);
  if (heading !== null) {
    const bodyStart = heading.index + heading[0].length;
    const next = sections.slice(bodyStart).search(/^## /m);
    const end = next === -1 ? sections.length : bodyStart + next;
    curated = sections.slice(bodyStart, end).trim();
    sections = sections.slice(0, heading.index) + sections.slice(end);
  }

  const parts = [`## v${version} (${date})`];
  if (curated !== "") parts.push(curated);
  if (commits.length > 0) {
    const list = commits.map((subject) => `- ${subject}`).join("\n");
    parts.push(`<details><summary>Commits</summary>\n\n${list}\n\n</details>`);
  }

  const top = preamble.trim() === "" ? "# Changelog" : preamble.trimEnd();
  const below = sections.trim() === "" ? "" : `\n${sections.trimEnd()}\n`;
  return `${top}\n\n${UNRELEASED}\n\n${parts.join("\n\n")}\n${below}`;
}

export async function runRelease(options: ReleaseOptions): Promise<ReleasePlan> {
  const { repoRoot, kind } = options;
  const home = options.home ?? fastHome();
  const plan = await planRelease(repoRoot, kind);
  if (options.dryRun === true) return plan;

  try {
    for (const pkg of plan.packages) writeVersion(repoRoot, pkg.dir, plan.version);
    writeFileSync(join(repoRoot, "CHANGELOG.md"), plan.changelog);
    if (plan.templatesCarried) writeFileSync(join(repoRoot, SYNCED_VERSION), `${plan.version}\n`);
    // The lockfile records workspace versions, so it moves with them.
    if (existsSync(join(repoRoot, "bun.lock"))) await sh(["bun", "install"], repoRoot);
    await sh(["git", "add", "-A"], repoRoot);
    // The pre-commit hook runs the full gate, so this is where a release is refused.
    await sh(["git", "commit", "-q", "-m", `chore(release): v${plan.version}`], repoRoot);
  } catch (error) {
    // planRelease proved the tree clean, so everything here is ours to discard.
    await sh(["git", "reset", "-q", "--hard", "HEAD"], repoRoot);
    await sh(["git", "clean", "-fdq"], repoRoot);
    throw error;
  }
  await sh(["git", "tag", `v${plan.version}`], repoRoot);

  await options.beforePack?.();
  const releaseDir = join(home, "releases", plan.version);
  mkdirSync(releaseDir, { recursive: true });
  const tarballs: Record<string, string> = {};
  for (const pkg of plan.packages) {
    await sh(
      ["bun", "pm", "pack", "--destination", releaseDir],
      join(repoRoot, "packages", pkg.dir),
    );
    const base = pkg.name.replace(/^@/, "").replace("/", "-");
    tarballs[pkg.name] = join(releaseDir, `${base}-${plan.version}.tgz`);
  }
  const release: Release = { version: plan.version, tarballs };
  writeFileSync(join(releaseDir, "release.json"), `${JSON.stringify(release, null, 2)}\n`);
  writeFileSync(join(home, "releases", "latest.json"), `${JSON.stringify(release, null, 2)}\n`);
  return plan;
}
