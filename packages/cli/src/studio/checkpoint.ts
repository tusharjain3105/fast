// PRD-154 step 2: a git checkpoint of the app before each Claude turn, and undo back to it.
// A checkpoint is a plain commit on the current branch holding every change in the app's
// folder (never .fast, never node_modules), made without hooks so a failing lint hook cannot
// block it. Undo saves the current state as one more checkpoint, then puts the folder back as
// it was, so an undo can itself be undone.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readProvenanceFiles } from "./app-files";
import type { ChangedFile, FileStatus } from "./threads";

export const CHECKPOINT_PREFIX = "fast studio: checkpoint";

export interface GitInfo {
  repo: boolean;
  /** The repository's top folder: the app itself, or a parent repo the app lives in. */
  top: string | null;
  branch: string | null;
}

export interface Checkpoint {
  sha: string;
  /** False when nothing had changed and the checkpoint is the existing HEAD. */
  created: boolean;
}

export interface CheckpointEntry {
  sha: string;
  subject: string;
  at: string;
}

// The app's folder, never Studio's own state or installed packages.
const APP_PATHS = [".", ":(exclude).fast", ":(exclude)node_modules"];
const DEFAULT_GITIGNORE = "node_modules\n.fast\ndist\n.env\n.env.*\n!.env.example\n*.db\n";
// Only when the user has no identity configured; their own name is used otherwise.
const FALLBACK_IDENTITY = { name: "Fast Studio", email: "studio@fast.invalid" };
const SHA = /^[0-9a-f]{40}$/;

interface GitResult {
  ok: boolean;
  out: string;
  err: string;
}

/**
 * The environment for git, without any GIT_* Studio inherited: GIT_DIR or GIT_INDEX_FILE from a
 * hook or a tool that started Studio would point every command at another repository.
 */
function gitEnv(extra: Record<string, string>): Record<string, string | undefined> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  return { ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", ...extra };
}

function git(root: string, args: string[], env: Record<string, string> = {}): GitResult {
  const run = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd: root,
    env: gitEnv(env),
    stdout: "pipe",
    stderr: "pipe",
  });
  return { ok: run.exitCode === 0, out: run.stdout.toString(), err: run.stderr.toString().trim() };
}

function must(root: string, args: string[], env?: Record<string, string>): string {
  const result = git(root, args, env);
  if (!result.ok) throw new Error(`git ${args[0]} failed: ${result.err}`);
  return result.out;
}

export function gitInfo(root: string): GitInfo {
  const top = git(root, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return { repo: false, top: null, branch: null };
  const branch = git(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  return {
    repo: true,
    top: top.out.trim(),
    branch: branch.ok ? branch.out.trim() || null : null,
  };
}

function identityArgs(root: string, env: Record<string, string>): string[] {
  const email = git(root, ["config", "user.email"], env);
  if (email.ok && email.out.trim() !== "") return [];
  return [
    "-c",
    `user.name=${FALLBACK_IDENTITY.name}`,
    "-c",
    `user.email=${FALLBACK_IDENTITY.email}`,
  ];
}

function headSha(root: string): string | null {
  const head = git(root, ["rev-parse", "--verify", "-q", "HEAD"]);
  return head.ok ? head.out.trim() : null;
}

/** Stages every change under the app except Studio's state and packages, ignored or not. */
function stageApp(root: string, env: Record<string, string>): void {
  // Listed, then added by name: `git add` with an exclude naming an ignored folder fails.
  const listed = must(
    root,
    ["ls-files", "--modified", "--deleted", "--others", "--exclude-standard", "-z", "--", "."],
    env,
  )
    .split("\0")
    .filter((path) => path !== "" && !/^(\.fast|node_modules)(\/|$)/.test(path));
  if (listed.length === 0) return;
  const run = Bun.spawnSync(["git", "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], {
    cwd: root,
    env: gitEnv(env),
    stdin: new TextEncoder().encode(listed.join("\0")),
    stderr: "pipe",
  });
  if (run.exitCode !== 0) throw new Error(`git add failed: ${run.stderr.toString().trim()}`);
}

function commitAll(root: string, subject: string, env: Record<string, string>): Checkpoint {
  stageApp(root, env);
  const staged = git(root, ["diff", "--cached", "--quiet", "--", ...APP_PATHS], env);
  const head = headSha(root);
  if (staged.ok && head !== null) return { sha: head, created: false };
  must(
    root,
    [
      ...identityArgs(root, env),
      "commit",
      "-q",
      "--no-verify",
      "--allow-empty",
      "-m",
      subject,
      // Only the app's folder, whatever else is staged in a parent repo.
      "--",
      ...APP_PATHS,
    ],
    env,
  );
  return { sha: must(root, ["rev-parse", "HEAD"], env).trim(), created: true };
}

function quoteTitle(title: string): string {
  const line = title.replace(/\s+/g, " ").trim();
  return line.length > 72 ? `${line.slice(0, 71)}…` : line;
}

/** Commits the app's changes before a turn; null when the app is not in a git repo. */
export function createCheckpoint(
  root: string,
  title: string,
  env: Record<string, string> = {},
): Checkpoint | null {
  if (!gitInfo(root).repo) return null;
  return commitAll(root, `${CHECKPOINT_PREFIX} before "${quoteTitle(title)}"`, env);
}

/** `git init` with a .gitignore when there is none, and the first checkpoint. */
export function initRepo(root: string): string {
  if (gitInfo(root).repo) throw new Error("The app is already in a git repository.");
  must(root, ["init", "-q"]);
  const ignore = join(root, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, DEFAULT_GITIGNORE);
  return commitAll(root, `${CHECKPOINT_PREFIX} initial checkpoint`, {}).sha;
}

function statusOf(letter: string): FileStatus {
  if (letter === "A") return "added";
  if (letter === "D") return "deleted";
  return "modified";
}

/** What changed in the app's folder since the checkpoint, sorted by path. */
export function changedSince(root: string, sha: string): { path: string; status: FileStatus }[] {
  if (!SHA.test(sha)) return [];
  const changes = new Map<string, FileStatus>();
  const diff = must(root, [
    "diff",
    "--relative",
    "--no-renames",
    "--name-status",
    "-z",
    sha,
    "--",
    ...APP_PATHS,
  ]).split("\0");
  for (let i = 0; i + 1 < diff.length; i += 2) {
    const letter = diff[i] ?? "";
    const path = diff[i + 1] ?? "";
    if (path !== "") changes.set(path, statusOf(letter.charAt(0)));
  }
  const untracked = must(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...APP_PATHS,
  ]);
  for (const path of untracked.split("\0")) if (path !== "") changes.set(path, "added");
  return [...changes]
    .map(([path, status]) => ({ path, status }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export interface UndoResult {
  /** The checkpoint holding what was undone, or null when nothing had changed. */
  saved: string | null;
  files: { path: string; status: FileStatus }[];
}

/** Puts the app's folder back as it was at `sha`, after checkpointing the current state. */
export function restoreCheckpoint(root: string, sha: string): UndoResult {
  if (!SHA.test(sha)) throw new Error("A checkpoint is a full commit id.");
  if (!git(root, ["cat-file", "-e", `${sha}^{commit}`]).ok) {
    throw new Error(`No such checkpoint: ${sha}`);
  }
  const files = changedSince(root, sha);
  if (files.length === 0) return { saved: null, files };
  const short = sha.slice(0, 7);
  const saved = commitAll(root, `${CHECKPOINT_PREFIX} before undo to ${short}`, {});
  // Tracked files the checkpoint lacks are removed; everything is now tracked after `saved`.
  must(root, ["restore", `--source=${sha}`, "--staged", "--worktree", "--", ...APP_PATHS]);
  commitAll(root, `${CHECKPOINT_PREFIX} undo to ${short}`, {});
  return { saved: saved.created ? saved.sha : null, files };
}

/** Studio's checkpoints touching the app, newest first. */
export function listCheckpoints(root: string, limit = 50): CheckpointEntry[] {
  if (!gitInfo(root).repo || headSha(root) === null) return [];
  const log = git(root, [
    "log",
    `--max-count=${limit}`,
    "--fixed-strings",
    `--grep=${CHECKPOINT_PREFIX}`,
    "--format=%H%x1f%s%x1f%cI",
    "--",
    ".",
  ]);
  if (!log.ok) return [];
  return log.out
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [sha = "", subject = "", at = ""] = line.split("\x1f");
      return { sha, subject, at };
    })
    .filter((entry) => entry.subject.startsWith(CHECKPOINT_PREFIX));
}

function sha256File(path: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Who changed each file in a turn: a Fast tool when the provenance ledger has it written
 * since the turn began and the file is still what the tool wrote; fast-edited when it changed
 * after; Claude for everything else.
 */
export function labelChanges(
  root: string,
  changes: { path: string; status: FileStatus }[],
  sinceMs: number,
): ChangedFile[] {
  const ledger = readProvenanceFiles(root);
  return changes.map((change) => {
    const entry = ledger[change.path];
    const written = entry === undefined ? Number.NaN : Date.parse(entry.at);
    if (entry === undefined || !(written >= sinceMs) || change.status === "deleted") {
      return { ...change, by: "claude" };
    }
    const same = Object.is(sha256File(join(root, change.path)), entry.sha256);
    return { ...change, by: same ? "fast" : "fast-edited" };
  });
}
