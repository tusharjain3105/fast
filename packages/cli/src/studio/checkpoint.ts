// PRD-154 step 2: a git checkpoint of the app before each Claude turn, and undo back to it.
// A checkpoint is a plain commit on the current branch holding every change in the app's
// folder (never .fast, node_modules or a secret), made without hooks, signing or any program
// the repository's config could name, so neither a failing lint hook nor a hostile config can
// block it or run through it. Undo saves the current state as one more checkpoint, then puts the folder back as
// it was, so an undo can itself be undone.

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { readProvenanceFiles } from "./app-files";
import { envSecretValues } from "./redact";
import type { ChangedFile, FileStatus } from "./threads";

export const CHECKPOINT_PREFIX = "fast studio: checkpoint";
/** In the body of every commit Studio makes, so History tells them from the user's own. */
export const STUDIO_TRAILER = "Made-by: Fast Studio";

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
export const APP_PATHS = [".", ":(exclude).fast", ":(exclude)node_modules"];
const DEFAULT_GITIGNORE = [
  "node_modules",
  ".fast",
  "dist",
  ".env",
  ".env.*",
  "!.env.example",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_*",
  "credentials.json",
  "service-account*.json",
  ".netrc",
  "*.db",
  "*.db-*",
  "*.sqlite*",
  ".npmrc",
  "",
].join("\n");
// Only when the user has no identity configured; their own name is used otherwise.
const FALLBACK_IDENTITY = { name: "Fast Studio", email: "studio@fast.invalid" };
const SHA = /^[0-9a-f]{40}$/;
const GIT_TIMEOUT_MS = 30_000;

/**
 * Files no checkpoint ever holds, whatever .gitignore says: env files (but .env.example), keys
 * and certificates, local databases, npm credentials. Matched on the file name.
 */
const SECRET_NAME =
  /^(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_.*|.*\.db|.*\.db-.*|.*\.sqlite.*|\.npmrc|\.netrc|credentials\.json|service-account.*\.json)$/;

export function isSecretPath(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name !== ".env.example" && SECRET_NAME.test(name);
}

const SCAN_MAX_BYTES = 2 * 1024 * 1024;

/** The staged files whose content holds a secret value from the app's .env files. */
function filesHoldingEnvSecrets(root: string, paths: readonly string[]): string[] {
  const secrets = envSecretValues(root);
  if (secrets.length === 0) return [];
  return paths.filter((path) => {
    const full = join(root, path);
    try {
      const stat = lstatSync(full);
      if (!stat.isFile() || stat.size > SCAN_MAX_BYTES) return false;
      const text = readFileSync(full, "utf8");
      return secrets.some((value) => text.includes(value));
    } catch {
      return false;
    }
  });
}

export function keep(path: string): boolean {
  return path !== "" && !/^(\.fast|node_modules)(\/|$)/.test(path) && !isSecretPath(path);
}

// Settings that make git run a program of the repository's choosing. Studio will not run git in
// a repository whose own config sets any of them.
const RUNS_PROGRAMS: RegExp[] = [
  /^core\.(fsmonitor|hookspath|sshcommand|pager|editor|askpass|gitproxy|alternaterefscommand)$/,
  /^merge\..+\.driver$/,
  /^uploadpack\.packobjectshook$/,
  /^remote\..+\.vcs$/,
  /^sequence\.editor$/,
  /^credential\.(.+\.)?helper$/,
  /^diff\.(external|.+\.(textconv|command))$/,
  /^gpg\.(.+\.)?program$/,
  /^pager\./,
  /\.(uploadpack|receivepack)$/,
];
// Whole sections that do: filter drivers, includes of other config files, and aliases (a `!`
// alias is a shell command).
const RISKY_SECTION = /^(filter|include|includeif)$/;
const RISKY_ANY_KEY = /^alias\./;

/** The first setting in a git config file that can run a program, or null. */
export function riskyGitSetting(text: string): string | null {
  let section = "";
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[;#].*$/, "").trim();
    let rest = line;
    const header = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"([^"]*)")?\s*\]/.exec(line);
    if (header !== null) {
      const name = (header[1] ?? "").toLowerCase();
      if (RISKY_SECTION.test(name.split(".")[0] ?? "")) return name.split(".")[0] ?? name;
      section = header[2] === undefined ? name : `${name}.${header[2].toLowerCase()}`;
      // Git reads a key on the header's own line too: `[core] sshCommand = x`.
      rest = line.slice(header[0].length).trim();
    }
    const key = /^([A-Za-z][A-Za-z0-9-]*)\s*(=|$)/.exec(rest)?.[1];
    if (key === undefined || section === "") continue;
    const full = `${section}.${key.toLowerCase()}`;
    if (RISKY_ANY_KEY.test(full) || RUNS_PROGRAMS.some((pattern) => pattern.test(full))) {
      return full;
    }
  }
  return null;
}

// Forced for every command, over anything a config file says.
const SAFE_CONFIG = [
  "core.fsmonitor=false",
  "core.hooksPath=/dev/null",
  "commit.gpgsign=false",
  "tag.gpgsign=false",
  "core.untrackedCache=false",
  "protocol.file.allow=never",
  "core.pager=cat",
  "diff.external=",
];

export interface GitResult {
  ok: boolean;
  out: string;
  err: string;
}

/**
 * The environment for git: no GIT_* Studio inherited (GIT_DIR or GIT_INDEX_FILE from a hook
 * would aim every command at another repository), and no system or global config file, so
 * only the repository's own config, checked first, is read.
 */
function gitEnv(extra: Record<string, string>): Record<string, string | undefined> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  return {
    ...env,
    ...extra,
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

export async function git(
  root: string,
  args: string[],
  env: Record<string, string> = {},
  stdin?: Uint8Array,
): Promise<GitResult> {
  const config = SAFE_CONFIG.flatMap((setting) => ["-c", setting]);
  const proc = Bun.spawn(["git", ...config, ...args], {
    cwd: root,
    env: gitEnv(env),
    stdin: stdin ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill("SIGKILL"), GIT_TIMEOUT_MS);
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  return { ok: code === 0, out, err: err.trim() };
}

export async function must(
  root: string,
  args: string[],
  env?: Record<string, string>,
): Promise<string> {
  const result = await git(root, args, env);
  if (!result.ok) throw new Error(`git ${args[0]} failed: ${result.err}`);
  return result.out;
}

export async function gitInfo(root: string): Promise<GitInfo> {
  const top = await git(root, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return { repo: false, top: null, branch: null };
  const branch = await git(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  return {
    repo: true,
    top: top.out.trim(),
    branch: branch.ok ? branch.out.trim() || null : null,
  };
}

/** Refuses a repository whose own config would make git run a program. */
export async function assertSafeRepo(root: string): Promise<void> {
  const dirs = await git(root, ["rev-parse", "--git-common-dir", "--absolute-git-dir"]);
  if (!dirs.ok) throw new Error(`git rev-parse failed: ${dirs.err}`);
  const [common = "", own = ""] = dirs.out.trim().split("\n");
  const files = [join(resolve(root, common), "config"), join(own, "config.worktree")];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const found = riskyGitSetting(readFileSync(file, "utf8"));
    if (found !== null) {
      throw new Error(
        `Studio will not run git in this repository: ${file} sets "${found}", ` +
          "which can make git run a program. Remove it to turn checkpoints back on.",
      );
    }
  }
}

/** The user's own name, email and global excludes file, read without running anything. */
export async function userArgs(root: string, env: Record<string, string>): Promise<string[]> {
  const read = async (key: string): Promise<string> => {
    const run = Bun.spawn(["git", "config", "--global", "--get", key], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: env.HOME ?? process.env.HOME, GIT_CONFIG_NOSYSTEM: "1" },
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(run.stdout).text();
    await run.exited;
    return out.trim().split("\n")[0] ?? "";
  };
  const [name, email, excludes] = await Promise.all([
    read("user.name"),
    read("user.email"),
    read("core.excludesFile"),
  ]);
  const args = [
    "-c",
    `user.name=${name || FALLBACK_IDENTITY.name}`,
    "-c",
    `user.email=${email || FALLBACK_IDENTITY.email}`,
  ];
  if (excludes !== "") args.push("-c", `core.excludesFile=${excludes}`);
  return args;
}

export async function headSha(root: string): Promise<string | null> {
  const head = await git(root, ["rev-parse", "--verify", "-q", "HEAD"]);
  return head.ok ? head.out.trim() : null;
}

export function nulList(paths: string[]): Uint8Array {
  return new TextEncoder().encode(paths.join("\0"));
}

/** Commits every change under the app but Studio's state, packages and secrets. */
export async function commitAll(
  root: string,
  subject: string,
  env: Record<string, string>,
  body: string = STUDIO_TRAILER,
): Promise<Checkpoint> {
  await assertSafeRepo(root);
  const user = await userArgs(root, env);
  // Listed, then added by name: `git add` with an exclude naming an ignored folder fails.
  const changed = (
    await must(
      root,
      [
        ...user,
        "ls-files",
        "--modified",
        "--deleted",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        ".",
      ],
      env,
    )
  )
    .split("\0")
    .filter(keep);
  if (changed.length > 0) {
    // Literal: a file named `*` is that file, not every file, .env included.
    const add = await git(
      root,
      ["--literal-pathspecs", "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
      env,
      nulList(changed),
    );
    if (!add.ok) throw new Error(`git add failed: ${add.err}`);
  }
  // Only what is staged under the app and is not a secret, whatever else a parent repo stages.
  const staged = (
    await must(
      root,
      ["diff", "--cached", "--relative", "--name-only", "--no-renames", "-z", "--", ...APP_PATHS],
      env,
    )
  )
    .split("\0")
    .filter(keep);
  const head = await headSha(root);
  if (staged.length === 0 && head !== null) return { sha: head, created: false };
  const leaking = filesHoldingEnvSecrets(root, staged);
  if (leaking.length > 0) {
    await git(
      root,
      ["--literal-pathspecs", "reset", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"],
      env,
      nulList(staged),
    );
    throw new Error(
      `Studio will not commit ${leaking.join(", ")}: ${leaking.length === 1 ? "it holds" : "they hold"} a secret value from the app's .env. Move it back to env.ts and .env, then try again.`,
    );
  }
  const commit = await git(
    root,
    [
      "--literal-pathspecs",
      ...user,
      "commit",
      "-q",
      "--no-verify",
      "--allow-empty",
      "-m",
      subject,
      "-m",
      body,
      ...(staged.length > 0 ? ["--pathspec-from-file=-", "--pathspec-file-nul"] : []),
    ],
    env,
    staged.length > 0 ? nulList(staged) : undefined,
  );
  if (!commit.ok) throw new Error(`git commit failed: ${commit.err}`);
  return { sha: (await must(root, ["rev-parse", "HEAD"], env)).trim(), created: true };
}

function quoteTitle(title: string): string {
  const line = title.replace(/\s+/g, " ").trim();
  return line.length > 72 ? `${line.slice(0, 71)}…` : line;
}

/** Commits the app's changes before a turn; null when the app is not in a git repo. */
export async function createCheckpoint(
  root: string,
  title: string,
  env: Record<string, string> = {},
): Promise<Checkpoint | null> {
  if (!(await gitInfo(root)).repo) return null;
  return commitAll(root, `${CHECKPOINT_PREFIX} before "${quoteTitle(title)}"`, env);
}

/** `git init` with a .gitignore when there is none, and the first checkpoint. */
export async function initRepo(
  root: string,
  o: { subject?: string; branch?: string } = {},
): Promise<string> {
  if ((await gitInfo(root)).repo) throw new Error("The app is already in a git repository.");
  await must(root, ["init", "-q", ...(o.branch === undefined ? [] : ["-b", o.branch])]);
  const ignore = join(root, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, DEFAULT_GITIGNORE);
  return (await commitAll(root, o.subject ?? `${CHECKPOINT_PREFIX} initial checkpoint`, {})).sha;
}

function statusOf(letter: string): FileStatus {
  if (letter === "A") return "added";
  if (letter === "D") return "deleted";
  return "modified";
}

/** What changed in the app's folder since the checkpoint, sorted by path; never a secret. */
export async function changedSince(
  root: string,
  sha: string,
): Promise<{ path: string; status: FileStatus }[]> {
  if (!SHA.test(sha)) return [];
  const changes = new Map<string, FileStatus>();
  const diff = (
    await must(root, [
      "diff",
      "--relative",
      "--no-renames",
      "--name-status",
      "-z",
      sha,
      "--",
      ...APP_PATHS,
    ])
  ).split("\0");
  for (let i = 0; i + 1 < diff.length; i += 2) {
    const letter = diff[i] ?? "";
    const path = diff[i + 1] ?? "";
    if (keep(path)) changes.set(path, statusOf(letter.charAt(0)));
  }
  const untracked = await must(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...APP_PATHS,
  ]);
  for (const path of untracked.split("\0")) if (keep(path)) changes.set(path, "added");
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
export async function restoreCheckpoint(
  root: string,
  sha: string,
  verb: "undo" | "rewind" = "undo",
): Promise<UndoResult> {
  if (!SHA.test(sha)) throw new Error("A checkpoint is a full commit id.");
  if (!(await git(root, ["cat-file", "-e", `${sha}^{commit}`])).ok) {
    throw new Error(`No such checkpoint: ${sha}`);
  }
  const files = await changedSince(root, sha);
  if (files.length === 0) return { saved: null, files };
  const short = sha.slice(0, 7);
  const saved = await commitAll(root, `${CHECKPOINT_PREFIX} before ${verb} to ${short}`, {});
  // By name, so no secret is ever restored over; a file the checkpoint lacks is removed.
  const restore = await git(
    root,
    [
      "--literal-pathspecs",
      "restore",
      `--source=${sha}`,
      "--staged",
      "--worktree",
      "--pathspec-from-file=-",
      "--pathspec-file-nul",
    ],
    {},
    nulList(files.map((file) => file.path)),
  );
  if (!restore.ok) throw new Error(`git restore failed: ${restore.err}`);
  await commitAll(root, `${CHECKPOINT_PREFIX} ${verb} to ${short}`, {});
  return { saved: saved.created ? saved.sha : null, files };
}

/** Studio's checkpoints touching the app, newest first. */
export async function listCheckpoints(root: string, limit = 50): Promise<CheckpointEntry[]> {
  if (!(await gitInfo(root)).repo || (await headSha(root)) === null) return [];
  const log = await git(root, [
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
