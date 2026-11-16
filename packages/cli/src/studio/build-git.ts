// PRD-154 step 4 (FR8): the git behind Build it, Keep, Discard and History. A build runs on its
// own branch from a checkpoint; keep merges it (fast-forward when it can, a merge commit when the
// base moved, never forced); discard deletes it. Undo only this is a revert and rewind is a
// restore, each a new commit after a checkpoint, so nothing in the history is ever rewritten.
// Every command runs through checkpoint.ts's hardened git (no inherited GIT_*, no hooks, no
// program a repository's config could name).

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";

import { readProvenanceFiles } from "./app-files";
import {
  APP_PATHS,
  assertSafeRepo,
  changedSince,
  type Checkpoint,
  CHECKPOINT_PREFIX,
  commitAll,
  git,
  gitInfo,
  labelChanges,
  must,
  restoreCheckpoint,
  STUDIO_TRAILER,
  type UndoResult,
  userArgs,
} from "./checkpoint";
import { LEGACY_STATE_DIR, statePath } from "./state-dir";
import type { FileAuthor, FileStatus } from "./threads";

export const BUILD_BRANCH_PREFIX = "studio/build-";
/** Preview worktrees, in Studio's state folder outside the app. */
export function previewDir(root: string): string {
  return statePath(root, "preview");
}
const STUDIO_PREFIX = "fast studio:";
const SHA = /^[0-9a-f]{40}$/;
const BUILD_ID = /^[0-9a-f]{6,12}$/;
const PATCH_MAX = 200_000;

export interface BuildBranch {
  branch: string;
  /** The branch the build started from, which Keep merges into. */
  base: string;
  /** The checkpoint the build branch starts at. */
  baseSha: string;
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The branch the app is on, in a repository of its own: a build never switches a parent repo. */
async function ownBranch(root: string): Promise<string> {
  const info = await gitInfo(root);
  if (!info.repo || info.top === null) throw new Error("The app is not a git repository.");
  if (!Object.is(realOrSelf(info.top), realOrSelf(root))) {
    throw new Error(
      `Studio builds on a branch only in the app's own repository, and this app is inside ${info.top}.`,
    );
  }
  if (info.branch === null) {
    throw new Error("The app is not on a branch (detached HEAD); switch to one first.");
  }
  await assertSafeRepo(root);
  return info.branch;
}

function quote(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 72 ? `${line.slice(0, 71)}…` : line;
}

/** Checkpoints the current branch, then creates studio/build-<id> there and switches to it. */
export async function startBuildBranch(
  root: string,
  id: string,
  title: string,
): Promise<BuildBranch> {
  if (!BUILD_ID.test(id)) throw new Error("A build id is 6 to 12 hex characters.");
  const base = await ownBranch(root);
  if (base.startsWith(BUILD_BRANCH_PREFIX)) {
    throw new Error(`The app is already on the build branch ${base}; keep or discard it first.`);
  }
  const branch = `${BUILD_BRANCH_PREFIX}${id}`;
  if ((await git(root, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`])).ok) {
    throw new Error(`The branch ${branch} exists already.`);
  }
  const checkpoint = await commitAll(root, `${CHECKPOINT_PREFIX} before "${quote(title)}"`, {});
  await must(root, ["switch", "-q", "-c", branch, checkpoint.sha]);
  return { branch, base, baseSha: checkpoint.sha };
}

/** Commits what the build changed, on the build branch. */
export async function commitBuild(root: string, title: string): Promise<Checkpoint> {
  return commitAll(root, `${STUDIO_PREFIX} build "${quote(title)}"`, {});
}

async function onBranch(root: string, b: BuildBranch): Promise<void> {
  const current = await ownBranch(root);
  if (!Object.is(current, b.branch)) {
    throw new Error(`The app is not on ${b.branch} (it is on ${current}).`);
  }
}

/**
 * Merges the build into its base: a fast-forward when the base has not moved, otherwise a merge
 * commit. A conflict aborts the merge and switches back to the build branch, both untouched.
 */
export async function keepBuild(
  root: string,
  b: BuildBranch,
): Promise<{ how: "fast-forward" | "merge"; sha: string }> {
  await onBranch(root, b);
  await commitAll(root, `${CHECKPOINT_PREFIX} before keeping ${b.branch}`, {});
  await must(root, ["switch", "-q", "--", b.base]);
  let how: "fast-forward" | "merge" = "fast-forward";
  const ff = await git(root, ["merge", "--ff-only", "-q", `refs/heads/${b.branch}`]);
  if (!ff.ok) {
    how = "merge";
    const user = await userArgs(root, {});
    const merge = await git(root, [
      ...user,
      "merge",
      "--no-ff",
      "--no-verify",
      "-q",
      "-m",
      `${STUDIO_PREFIX} keep ${b.branch}`,
      "-m",
      STUDIO_TRAILER,
      `refs/heads/${b.branch}`,
    ]);
    if (!merge.ok) {
      await git(root, ["merge", "--abort"]);
      await git(root, ["switch", "-q", "--", b.branch]);
      throw new Error(
        `Keeping the build would conflict with changes made on ${b.base} since it started; nothing was merged. ${merge.err}`.trim(),
      );
    }
  }
  await must(root, ["branch", "-d", "--", b.branch]);
  return { how, sha: (await must(root, ["rev-parse", "HEAD"])).trim() };
}

/** Switches back to the base and deletes the build branch with everything on it. */
export async function discardBuild(root: string, b: BuildBranch): Promise<void> {
  await onBranch(root, b);
  // Saved on the branch first, so the switch neither carries it over nor refuses.
  await commitAll(root, `${CHECKPOINT_PREFIX} before discarding ${b.branch}`, {});
  await must(root, ["switch", "-q", "--", b.base]);
  await must(root, ["branch", "-D", "--", b.branch]);
}

export interface DiffFile {
  path: string;
  status: FileStatus;
  by: FileAuthor;
  added: number;
  removed: number;
}

async function forkPoint(root: string, b: BuildBranch): Promise<string> {
  const base = await git(root, ["merge-base", `refs/heads/${b.base}`, "HEAD"]);
  return base.ok ? base.out.trim() : b.baseSha;
}

function lineCount(path: string): number {
  try {
    // Never through a link: the build could point one at any file the user can read.
    if (!lstatSync(path).isFile()) return 0;
    const text = readFileSync(path, "utf8");
    if (text === "") return 0;
    return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  } catch {
    return 0;
  }
}

/** Every file the build changed since it forked, committed or not, never a secret. */
export async function buildDiff(
  root: string,
  b: BuildBranch,
  sinceMs: number,
): Promise<DiffFile[]> {
  const from = await forkPoint(root, b);
  const changes = await changedSince(root, from);
  const counts = new Map<string, { added: number; removed: number }>();
  const numstat = await must(root, [
    "diff",
    "--relative",
    "--no-renames",
    "--numstat",
    "-z",
    from,
    "--",
    ...APP_PATHS,
  ]);
  for (const record of numstat.split("\0")) {
    const [added = "", removed = "", path = ""] = record.split("\t");
    if (path === "") continue;
    counts.set(path, { added: Number(added) || 0, removed: Number(removed) || 0 });
  }
  return labelChanges(root, changes, sinceMs).map((file) => {
    const count = counts.get(file.path) ?? {
      added: file.status === "added" ? lineCount(join(root, file.path)) : 0,
      removed: 0,
    };
    return { ...file, ...count };
  });
}

/** One file's change since the build forked, as a unified diff, capped. */
export async function filePatch(root: string, b: BuildBranch, path: string): Promise<string> {
  const files = await changedSince(root, await forkPoint(root, b));
  const file = files.find((f) => Object.is(f.path, path));
  if (file === undefined) throw new Error("That file did not change in this build.");
  const from = await forkPoint(root, b);
  const tracked = await git(root, [
    "--literal-pathspecs",
    "diff",
    "--relative",
    "--no-renames",
    from,
    "--",
    path,
  ]);
  let patch = tracked.out;
  if (patch === "" && file.status === "added") {
    const full = join(root, path);
    const stat = lstatSync(full);
    // A link shows where it points, never what it points at.
    const text = stat.isSymbolicLink()
      ? `(a link to ${readlinkSync(full)})`
      : stat.isFile()
        ? readFileSync(full, "utf8")
        : "";
    patch = text
      .split("\n")
      .map((line) => `+${line}`)
      .join("\n");
  }
  return patch.length > PATCH_MAX ? `${patch.slice(0, PATCH_MAX)}\n… (cut)` : patch;
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export interface HistoryEntry {
  sha: string;
  subject: string;
  at: string;
  /** studio: a commit Studio made (a checkpoint, a build, a keep); you: any other. */
  by: "studio" | "you";
  files: number;
  merge: boolean;
}

/** The current branch's commits touching the app, newest first. */
export async function listHistory(root: string, limit = 60): Promise<HistoryEntry[]> {
  const info = await gitInfo(root);
  if (!info.repo || !(await git(root, ["rev-parse", "--verify", "-q", "HEAD"])).ok) return [];
  const log = await git(root, [
    "log",
    `--max-count=${limit}`,
    "--format=%x1e%H%x1f%P%x1f%s%x1f%cI%x1f%b%x1d",
    "--name-only",
    "-m",
    "--first-parent",
    "--",
    ...APP_PATHS,
  ]);
  if (!log.ok) return [];
  const entries: HistoryEntry[] = [];
  for (const record of log.out.split("\x1e")) {
    if (record.trim() === "") continue;
    const [sha = "", parents = "", subject = "", at = "", rest = ""] = record.split("\x1f");
    const [body = "", names = ""] = rest.split("\x1d");
    const files = new Set(names.split("\n").filter((line) => line.trim() !== "")).size;
    const studio = body.includes(STUDIO_TRAILER) || subject.startsWith(STUDIO_PREFIX);
    entries.push({
      sha,
      subject,
      at,
      by: studio ? "studio" : "you",
      files,
      merge: parents.trim().includes(" "),
    });
  }
  return entries;
}

export async function listBuildBranches(
  root: string,
): Promise<{ branch: string; sha: string; at: string }[]> {
  const refs = await git(root, [
    "for-each-ref",
    "--format=%(refname:short)%1f%(objectname)%1f%(committerdate:iso-strict)",
    // A pattern matches whole path components, so the folder, then the prefix.
    "refs/heads/studio/",
  ]);
  if (!refs.ok) return [];
  return refs.out
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [branch = "", sha = "", at = ""] = line.split("\x1f");
      return { branch, sha, at };
    })
    .filter((entry) => entry.branch.startsWith(BUILD_BRANCH_PREFIX));
}

async function requireCommit(root: string, sha: string): Promise<void> {
  if (!SHA.test(sha)) throw new Error("A checkpoint is a full commit id.");
  if (!(await git(root, ["cat-file", "-e", `${sha}^{commit}`])).ok) {
    throw new Error(`No such commit: ${sha}`);
  }
}

/**
 * Undo only this: a checkpoint of the current state, then a revert of that one commit as a new
 * commit. A revert that conflicts with later work is abandoned and nothing changes.
 */
export async function undoOnly(
  root: string,
  sha: string,
): Promise<{ saved: string | null; sha: string }> {
  await requireCommit(root, sha);
  await ownBranch(root);
  const parents = (await must(root, ["rev-list", "--parents", "-n", "1", sha])).trim().split(" ");
  if (parents.length > 2) {
    throw new Error("That is a merge (a kept build); rewind to the point before it instead.");
  }
  if (parents.length < 2) throw new Error("The first commit cannot be undone on its own.");
  const subject = (await must(root, ["log", "-1", "--format=%s", sha])).trim();
  const saved = await commitAll(root, `${CHECKPOINT_PREFIX} before undoing ${sha.slice(0, 7)}`, {});
  const revert = await git(root, ["revert", "--no-commit", "--no-edit", sha]);
  if (!revert.ok) {
    if (!(await git(root, ["revert", "--abort"])).ok) {
      // Everything was committed just above, so HEAD is exactly what to put back.
      await git(root, ["restore", "--source=HEAD", "--staged", "--worktree", "--", ...APP_PATHS]);
    }
    throw new Error(
      "Undoing only that change conflicts with later changes to the same lines; nothing changed. Rewind to before it instead.",
    );
  }
  const done = await commitAll(
    root,
    `${STUDIO_PREFIX} undo only ${sha.slice(0, 7)} "${quote(subject)}"`,
    {},
  );
  return { saved: saved.created ? saved.sha : null, sha: done.sha };
}

/** Rewind to here: the folder as it was at `sha`, as a new commit after a checkpoint. */
export async function rewindTo(root: string, sha: string): Promise<UndoResult> {
  await requireCommit(root, sha);
  await ownBranch(root);
  return restoreCheckpoint(root, sha, "rewind");
}

// ---------------------------------------------------------------------------
// Preview: a commit checked out in a temporary worktree, for a second dev server
// ---------------------------------------------------------------------------

/** Checks out `sha` detached in Studio's state folder, sharing the app's installed packages. */
export async function addPreviewWorktree(root: string, sha: string): Promise<string> {
  await requireCommit(root, sha);
  await assertSafeRepo(root);
  const dir = join(previewDir(root), sha.slice(0, 12));
  if (existsSync(dir)) await removePreviewWorktree(root, dir);
  await must(root, ["worktree", "add", "-q", "--detach", dir, sha]);
  const modules = join(root, "node_modules");
  if (existsSync(modules) && !existsSync(join(dir, "node_modules"))) {
    symlinkSync(modules, join(dir, "node_modules"), "dir");
  }
  return dir;
}

export async function removePreviewWorktree(root: string, dir: string): Promise<void> {
  const bases = [previewDir(root), join(root, LEGACY_STATE_DIR, "preview")];
  if (!bases.some((base) => dir.startsWith(`${base}/`))) throw new Error("Not a preview worktree.");
  // The link first, so removing the worktree never walks into the app's packages.
  rmSync(join(dir, "node_modules"), { force: true });
  await git(root, ["worktree", "remove", "--force", dir]);
  rmSync(dir, { recursive: true, force: true });
  await git(root, ["worktree", "prune"]);
}

/** Removes every preview a previous Studio left behind, and the old in-app state folder. */
export async function cleanPreviews(root: string): Promise<void> {
  const legacy = join(root, LEGACY_STATE_DIR);
  for (const base of [previewDir(root), join(legacy, "preview")]) {
    if (!existsSync(base)) continue;
    if (!(await gitInfo(root)).repo) {
      rmSync(base, { recursive: true, force: true });
      continue;
    }
    for (const name of readdirSync(base)) await removePreviewWorktree(root, join(base, name));
  }
  // ensureStateDir moved what was worth keeping; only previews were left for here.
  rmSync(legacy, { recursive: true, force: true });
}

export interface CommitFile {
  path: string;
  added: number;
  removed: number;
  /** fast: a Fast tool wrote it as it is in this commit; claude: Studio's commit, by Claude; you. */
  by: "fast" | "claude" | "you";
}

const COMMIT_FILES_MAX = 200;

/** The files one commit changed in the app, with who wrote each. */
export async function commitFiles(root: string, sha: string): Promise<CommitFile[]> {
  await requireCommit(root, sha);
  const meta = await must(root, ["log", "-1", "--format=%s%x1f%b", sha]);
  const [subject = "", body = ""] = meta.split("\x1f");
  const studio = body.includes(STUDIO_TRAILER) || subject.startsWith(STUDIO_PREFIX);
  const numstat = await must(root, [
    "show",
    "--first-parent",
    "-m",
    "--relative",
    "--no-renames",
    "--numstat",
    "--format=",
    "-z",
    sha,
    "--",
    ...APP_PATHS,
  ]);
  const ledger = readProvenanceFiles(root);
  const files: CommitFile[] = [];
  for (const record of numstat.split("\0")) {
    const [added = "", removed = "", path = ""] = record.split("\t");
    if (path === "" || files.length >= COMMIT_FILES_MAX) continue;
    let by: CommitFile["by"] = studio ? "claude" : "you";
    const entry = ledger[path];
    if (studio && entry !== undefined) {
      const blob = await git(root, ["cat-file", "blob", `${sha}:${path}`]);
      if (blob.ok && Object.is(createHash("sha256").update(blob.out).digest("hex"), entry.sha256)) {
        by = "fast";
      }
    }
    files.push({ path, added: Number(added) || 0, removed: Number(removed) || 0, by });
  }
  return files;
}
