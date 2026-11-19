// PRD-154 step 5 (FR5): `bun create fast --studio` writes create-fast's base app, installs it and
// commits it once as STUDIO_BASE_COMMIT. Studio reads an app in that state as not built yet: it
// shows onboarding, and Build it writes the base again with the plan's own choices.

import { realpathSync, rmSync } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";

import { APP_PATHS, git, gitInfo } from "./checkpoint";

/** Kept in step with STUDIO_BASE_COMMIT in create-fast/scaffold.ts, published apart from the CLI. */
export const STUDIO_BASE_COMMIT = "New Fast app, ready for Studio";

// The lockfile appears when the person installs after `--no-install`; it changes no choice.
const IGNORED_CHANGES = new Set(["bun.lock"]);

function sameDir(a: string, b: string): boolean {
  try {
    return Object.is(realpathSync(a), realpathSync(b));
  } catch {
    return false;
  }
}

/**
 * True when the app is a repository of its own whose history is that one commit and whose files
 * are unchanged since: nothing in it is the person's work yet.
 */
export async function isStudioBase(root: string): Promise<boolean> {
  const info = await gitInfo(root);
  if (!info.repo || info.top === null || !sameDir(info.top, root)) return false;
  const count = await git(root, ["rev-list", "--count", "HEAD"]);
  if (!count.ok || count.out.trim() !== "1") return false;
  const subject = await git(root, ["log", "-1", "--format=%s"]);
  if (!subject.ok || subject.out.trim() !== STUDIO_BASE_COMMIT) return false;
  const changed = await git(root, [
    "status",
    "--porcelain",
    "-z",
    "--untracked-files=all",
    "--",
    ...APP_PATHS,
  ]);
  if (!changed.ok) return false;
  const paths = changed.out
    .split("\0")
    .filter((entry) => entry !== "")
    .map((entry) => entry.slice(3));
  return paths.every((path) => IGNORED_CHANGES.has(path));
}

/**
 * Removes the base commit's files, so Build it writes the base again with the plan's choices
 * (SEO or deploy files the plan turned off do not linger). Installed packages stay. Checks again
 * first: only an untouched base is cleared.
 */
export async function clearStudioBase(root: string): Promise<string[]> {
  if (!(await isStudioBase(root))) throw new Error("The app is not Studio's untouched base.");
  const listed = await git(root, ["ls-files", "-z"]);
  if (!listed.ok) throw new Error(`git ls-files failed: ${listed.err}`);
  const files = listed.out.split("\0").filter((path) => path !== "");
  for (const rel of files) {
    const clean = normalize(rel);
    if (isAbsolute(clean) || clean === ".." || clean.startsWith(`..${sep}`)) continue;
    rmSync(join(root, clean), { force: true });
  }
  return files;
}
