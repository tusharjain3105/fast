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
