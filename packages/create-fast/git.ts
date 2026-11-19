// Variables that point git at a repository other than the one in `cwd`. Git sets
// them for hooks, so a scaffold run from a hook would otherwise `git init` the
// hook's repository (and can flip its core.bare) instead of the new app.
// Kept in step with isolatedGitEnv() in @fast/cli's releases.ts; create-fast is
// published standalone, so it cannot import it.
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

export async function initRepo(dir: string): Promise<void> {
  await Bun.spawn(["git", "init"], {
    cwd: dir,
    stdout: "ignore",
    stderr: "ignore",
    env: isolatedGitEnv(),
  }).exited;
}

// Only when the user has no identity configured, as Fast Studio's own commits do.
const FALLBACK_IDENTITY = ["-c", "user.name=Fast Studio", "-c", "user.email=studio@fast.invalid"];

async function gitIn(dir: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  const proc = Bun.spawn(["git", ...args], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { ok: code === 0, out: code === 0 ? out : err };
}

/**
 * A new repository on `main` holding everything in `dir` as one commit, made without hooks or
 * signing. Fast Studio reads that commit's subject (STUDIO_BASE_COMMIT) to know the app is new.
 */
export async function initRepoWithCommit(dir: string, subject: string): Promise<void> {
  const init = await gitIn(dir, ["init", "-q", "-b", "main"]);
  if (!init.ok) throw new Error(`git init failed: ${init.out.trim()}`);
  const email = await gitIn(dir, ["config", "user.email"]);
  const identity = email.ok && email.out.trim() !== "" ? [] : FALLBACK_IDENTITY;
  const add = await gitIn(dir, ["add", "-A"]);
  if (!add.ok) throw new Error(`git add failed: ${add.out.trim()}`);
  const commit = await gitIn(dir, [
    ...identity,
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-q",
    "--no-verify",
    "-m",
    subject,
    "-m",
    "Made-by: Fast Studio",
  ]);
  if (!commit.ok) throw new Error(`git commit failed: ${commit.out.trim()}`);
}
