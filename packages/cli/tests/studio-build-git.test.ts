// PRD-154 step 4: the build branch, keep, discard and History's undo, rewind and preview, against
// throwaway repos. Every git these tests run strips inherited GIT_* variables, and every check
// that history was kept compares the reflog-free commit list before and after.

import { afterAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  addPreviewWorktree,
  BUILD_BRANCH_PREFIX,
  buildDiff,
  cleanPreviews,
  commitBuild,
  discardBuild,
  filePatch,
  keepBuild,
  listBuildBranches,
  listHistory,
  previewDir,
  removePreviewWorktree,
  rewindTo,
  startBuildBranch,
  undoOnly,
} from "../src/studio/build-git";
import { initRepo, STUDIO_TRAILER } from "../src/studio/checkpoint";

const BASE = process.env.FAST_STUDIO_GIT_TMP ?? tmpdir();
const dirs: string[] = [];

function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
}

function git(cwd: string, args: string[]): string {
  const run = Bun.spawnSync(
    ["git", "-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args],
    {
      env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_GLOBAL: "/dev/null" },
    },
  );
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString().trim();
}

function write(root: string, files: Record<string, string>): void {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
}

function freshDir(): string {
  mkdirSync(BASE, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(BASE, "fast-studio-build-git-")));
  dirs.push(dir);
  return dir;
}

async function newApp(): Promise<string> {
  const root = freshDir();
  write(root, {
    "package.json": '{ "name": "app" }\n',
    ".gitignore": "node_modules\n.fast\n.env\n",
    "routes/index.tsx": "export default () => <h1>home</h1>;\n",
  });
  await initRepo(root, { subject: "New Fast app", branch: "main" });
  return root;
}

/** Every commit reachable from any branch, oldest first: history kept means this only grows. */
function allCommits(root: string): string[] {
  return git(root, ["rev-list", "--all", "--reverse"]).split("\n").filter(Boolean);
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 4: a build runs on its own branch from a checkpoint
// ---------------------------------------------------------------------------

describe("build-git: the build branch", () => {
  it("initRepo: commits the new app as New Fast app on main, with Studio's trailer", async () => {
    const root = await newApp();
    expect(git(root, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    expect(git(root, ["log", "-1", "--format=%s"])).toBe("New Fast app");
    expect(git(root, ["log", "-1", "--format=%b"])).toContain(STUDIO_TRAILER);
  });

  it("startBuildBranch: checkpoints the base, then branches from that checkpoint and switches", async () => {
    const root = await newApp();
    write(root, { "routes/about.tsx": "export default () => <h1>about</h1>;\n" });
    const branch = await startBuildBranch(root, "a1b2c3", "Build the plan");
    expect(branch.branch).toBe(`${BUILD_BRANCH_PREFIX}a1b2c3`);
    expect(branch.base).toBe("main");
    expect(git(root, ["symbolic-ref", "--short", "HEAD"])).toBe("studio/build-a1b2c3");
    // The uncommitted file went into a checkpoint on main, which the branch starts from.
    expect(git(root, ["rev-parse", "main"])).toBe(branch.baseSha);
    expect(git(root, ["show", "--name-only", "--format=", "main"])).toContain("routes/about.tsx");
    expect(git(root, ["rev-parse", "HEAD"])).toBe(branch.baseSha);
  });

  it("startBuildBranch: refuses a bad id, a detached head and an app inside another repo", async () => {
    const root = await newApp();
    await expect(startBuildBranch(root, "../x", "t")).rejects.toThrow(/id/);
    git(root, ["checkout", "-q", "--detach"]);
    await expect(startBuildBranch(root, "abcdef", "t")).rejects.toThrow(/branch/);

    const outer = freshDir();
    write(outer, { "README.md": "outer\n" });
    git(outer, ["init", "-q", "-b", "main"]);
    git(outer, ["add", "-A"]);
    git(outer, ["commit", "-q", "-m", "outer"]);
    const inner = join(outer, "app");
    write(inner, { "package.json": "{}\n" });
    await expect(startBuildBranch(inner, "abcdef", "t")).rejects.toThrow(/own repository/);
    expect(git(outer, ["branch", "--list"])).not.toContain("studio/");
  });

  it("startBuildBranch: refuses to start a build on a build branch", async () => {
    const root = await newApp();
    await startBuildBranch(root, "abcdef", "t");
    await expect(startBuildBranch(root, "fedcba", "t")).rejects.toThrow(/already/);
  });
});

describe("build-git: keep", () => {
  it("keepBuild: fast-forwards the base when it has not moved, switches back and deletes the branch", async () => {
    const root = await newApp();
    const branch = await startBuildBranch(root, "aaaaaa", "t");
    write(root, { "routes/todos.tsx": "export default () => <h1>todos</h1>;\n" });
    await commitBuild(root, "Build the plan");
    // Left uncommitted: keep saves it on the branch first.
    write(root, { "routes/late.tsx": "export default () => <p>late</p>;\n" });
    const before = allCommits(root);
    const kept = await keepBuild(root, branch);
    expect(kept.how).toBe("fast-forward");
    expect(git(root, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    expect(existsSync(join(root, "routes/todos.tsx"))).toBe(true);
    expect(existsSync(join(root, "routes/late.tsx"))).toBe(true);
    expect(git(root, ["branch", "--list", "studio/*"])).toBe("");
    // Nothing that existed is gone.
    const after = allCommits(root);
    for (const sha of before) expect(after).toContain(sha);
    expect(git(root, ["status", "--porcelain"])).toBe("");
  });

  it("keepBuild: merges with a merge commit when the base moved, never rewriting it", async () => {
    const root = await newApp();
    const branch = await startBuildBranch(root, "bbbbbb", "t");
    write(root, { "routes/todos.tsx": "export default () => <h1>todos</h1>;\n" });
    await commitBuild(root, "Build the plan");
    // Someone commits on main meanwhile.
    git(root, ["switch", "-q", "main"]);
    write(root, { "README.md": "readme\n" });
    git(root, ["add", "README.md"]);
    git(root, ["commit", "-q", "-m", "readme"]);
    const mainBefore = git(root, ["rev-parse", "main"]);
    git(root, ["switch", "-q", branch.branch]);
    const kept = await keepBuild(root, branch);
    expect(kept.how).toBe("merge");
    expect(git(root, ["log", "-1", "--format=%s"])).toBe(`fast studio: keep ${branch.branch}`);
    // The old main is the merge's first parent: nothing rewritten.
    expect(git(root, ["rev-parse", "HEAD^1"])).toBe(mainBefore);
    expect(existsSync(join(root, "README.md"))).toBe(true);
    expect(existsSync(join(root, "routes/todos.tsx"))).toBe(true);
  });

  it("keepBuild: a conflicting merge is aborted and leaves both branches as they were", async () => {
    const root = await newApp();
    const branch = await startBuildBranch(root, "cccccc", "t");
    write(root, { "routes/index.tsx": "export default () => <h1>branch</h1>;\n" });
    await commitBuild(root, "Build");
    const branchHead = git(root, ["rev-parse", "HEAD"]);
    git(root, ["switch", "-q", "main"]);
    write(root, { "routes/index.tsx": "export default () => <h1>main</h1>;\n" });
    git(root, ["commit", "-q", "-am", "main edit"]);
    const mainHead = git(root, ["rev-parse", "HEAD"]);
    git(root, ["switch", "-q", branch.branch]);
    await expect(keepBuild(root, branch)).rejects.toThrow(/conflict/i);
    expect(git(root, ["symbolic-ref", "--short", "HEAD"])).toBe(branch.branch);
    expect(git(root, ["rev-parse", "HEAD"])).toBe(branchHead);
    expect(git(root, ["rev-parse", "main"])).toBe(mainHead);
    expect(git(root, ["status", "--porcelain"])).toBe("");
  });

  it("keepBuild: refuses when the app is not on that build branch", async () => {
    const root = await newApp();
    const branch = await startBuildBranch(root, "dddddd", "t");
    git(root, ["switch", "-q", "main"]);
    await expect(keepBuild(root, branch)).rejects.toThrow(/not on/);
  });
});

describe("build-git: discard", () => {
  it("discardBuild: switches back and deletes the branch; the base never saw the build", async () => {
    const root = await newApp();
    const mainBefore = git(root, ["rev-parse", "main"]);
    const branch = await startBuildBranch(root, "eeeeee", "t");
    write(root, { "routes/todos.tsx": "export default () => <h1>todos</h1>;\n" });
    await commitBuild(root, "Build");
    write(root, { "routes/uncommitted.tsx": "x\n" });
    await discardBuild(root, branch);
    expect(git(root, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    expect(git(root, ["rev-parse", "main"])).toBe(mainBefore);
    expect(existsSync(join(root, "routes/todos.tsx"))).toBe(false);
    expect(existsSync(join(root, "routes/uncommitted.tsx"))).toBe(false);
    expect(git(root, ["branch", "--list", "studio/*"])).toBe("");
  });
});

describe("build-git: the diff", () => {
  it("buildDiff: lists every file the branch changed, committed or not, with counts and who wrote it", async () => {
    const root = await newApp();
    const branch = await startBuildBranch(root, "ffffff", "t");
    const since = Date.now() - 1000;
    write(root, { "routes/todos.tsx": "a\nb\nc\n", "routes/index.tsx": "changed\n" });
    await commitBuild(root, "Build");
    write(root, { "server/x.ts": "x\n", ".env": "SECRET=1\n" });
    const files = await buildDiff(root, branch, since);
    expect(files.map((f) => f.path)).toEqual([
      "routes/index.tsx",
      "routes/todos.tsx",
      "server/x.ts",
    ]);
    const todos = files.find((f) => f.path === "routes/todos.tsx");
    expect(todos).toMatchObject({ status: "added", added: 3, removed: 0, by: "claude" });
    expect(files.find((f) => f.path === "routes/index.tsx")).toMatchObject({ status: "modified" });
  });

  it("filePatch and the counts: a path is literal, and a link is never read through", async () => {
    const root = await newApp();
    const branch = await startBuildBranch(root, "fafafa", "t");
    const since = Date.now() - 1000;
    const outside = join(freshDir(), "secret.txt");
    writeFileSync(outside, "outside-secret-1\noutside-secret-2\n");
    write(root, { "routes/[id].tsx": "one\n", "routes/i.tsx": "iii\n" });
    symlinkSync(outside, join(root, "routes", "link.tsx"));
    const files = await buildDiff(root, branch, since);
    expect(files.find((f) => f.path === "routes/link.tsx")).toMatchObject({ added: 0 });
    const linkPatch = await filePatch(root, branch, "routes/link.tsx");
    expect(linkPatch).not.toContain("outside-secret");
    // `[id]` as a glob matches routes/i.tsx; literal, it is only itself.
    const patch = await filePatch(root, branch, "routes/[id].tsx");
    expect(patch).toContain("+one");
    expect(patch).not.toContain("iii");
  });
});

// ---------------------------------------------------------------------------
// Task 4: History, undo only this, rewind, preview
// ---------------------------------------------------------------------------

describe("build-git: History", () => {
  it("listHistory: Studio's commits and the user's own, newest first, with file counts", async () => {
    const root = await newApp();
    write(root, { "routes/mine.tsx": "mine\n" });
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "My own edit"]);
    const branch = await startBuildBranch(root, "121212", "t");
    write(root, { "routes/a.tsx": "a\n", "routes/b.tsx": "b\n" });
    await commitBuild(root, "Build the plan");
    await keepBuild(root, branch);
    const entries = await listHistory(root);
    expect(entries[0]).toMatchObject({
      subject: 'fast studio: build "Build the plan"',
      by: "studio",
      files: 2,
    });
    const mine = entries.find((e) => e.subject === "My own edit");
    expect(mine).toMatchObject({ by: "you", files: 1 });
    expect(entries.at(-1)).toMatchObject({ subject: "New Fast app", by: "studio" });
  });

  it("listBuildBranches: lists studio/build-* branches only", async () => {
    const root = await newApp();
    git(root, ["branch", "feature"]);
    await startBuildBranch(root, "343434", "t");
    const branches = await listBuildBranches(root);
    expect(branches.map((b) => b.branch)).toEqual(["studio/build-343434"]);
  });

  it("undoOnly: reverts one commit as a new commit after a checkpoint, keeping later ones", async () => {
    const root = await newApp();
    write(root, { "routes/one.tsx": "one\n" });
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "one"]);
    const one = git(root, ["rev-parse", "HEAD"]);
    write(root, { "routes/two.tsx": "two\n" });
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "two"]);
    write(root, { "routes/dirty.tsx": "dirty\n" });
    const before = allCommits(root);
    const result = await undoOnly(root, one);
    expect(result.saved).not.toBeNull();
    expect(existsSync(join(root, "routes/one.tsx"))).toBe(false);
    expect(existsSync(join(root, "routes/two.tsx"))).toBe(true);
    expect(existsSync(join(root, "routes/dirty.tsx"))).toBe(true);
    const after = allCommits(root);
    for (const sha of before) expect(after).toContain(sha);
    expect(git(root, ["log", "-1", "--format=%s"])).toBe(
      `fast studio: undo only ${one.slice(0, 7)} "one"`,
    );
  });

  it("undoOnly: a revert that conflicts with later work is abandoned cleanly", async () => {
    const root = await newApp();
    write(root, { "routes/index.tsx": "v2\n" });
    git(root, ["commit", "-q", "-am", "v2"]);
    const v2 = git(root, ["rev-parse", "HEAD"]);
    write(root, { "routes/index.tsx": "v3\n" });
    git(root, ["commit", "-q", "-am", "v3"]);
    const head = git(root, ["rev-parse", "HEAD"]);
    await expect(undoOnly(root, v2)).rejects.toThrow(/later/);
    expect(git(root, ["rev-parse", "HEAD"])).toBe(head);
    expect(readFileSync(join(root, "routes/index.tsx"), "utf8")).toBe("v3\n");
    expect(git(root, ["status", "--porcelain"])).toBe("");
  });

  it("rewindTo: restores the folder as a new commit; every later commit stays reachable", async () => {
    const root = await newApp();
    const first = git(root, ["rev-parse", "HEAD"]);
    write(root, { "routes/one.tsx": "one\n", "routes/index.tsx": "changed\n" });
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "one"]);
    const before = allCommits(root);
    await rewindTo(root, first);
    expect(existsSync(join(root, "routes/one.tsx"))).toBe(false);
    expect(readFileSync(join(root, "routes/index.tsx"), "utf8")).toBe(
      "export default () => <h1>home</h1>;\n",
    );
    const after = allCommits(root);
    for (const sha of before) expect(after).toContain(sha);
    expect(after.length).toBeGreaterThan(before.length);
    expect(git(root, ["log", "-1", "--format=%s"])).toBe(
      `fast studio: checkpoint rewind to ${first.slice(0, 7)}`,
    );
  });

  it("preview: a detached worktree in Studio's state folder, removed after, the app untouched", async () => {
    const root = await newApp();
    const first = git(root, ["rev-parse", "HEAD"]);
    write(root, { "routes/one.tsx": "one\n" });
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "one"]);
    mkdirSync(join(root, "node_modules"), { recursive: true });
    const head = git(root, ["rev-parse", "HEAD"]);
    const dir = await addPreviewWorktree(root, first);
    expect(dir.startsWith(previewDir(root))).toBe(true);
    expect(dir.startsWith(root)).toBe(false);
    expect(existsSync(join(dir, "routes/index.tsx"))).toBe(true);
    expect(existsSync(join(dir, "routes/one.tsx"))).toBe(false);
    expect(existsSync(join(dir, "node_modules"))).toBe(true);
    expect(git(dir, ["rev-parse", "HEAD"])).toBe(first);
    expect(git(root, ["rev-parse", "HEAD"])).toBe(head);
    expect(git(root, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    await removePreviewWorktree(root, dir);
    expect(existsSync(dir)).toBe(false);
    expect(git(root, ["worktree", "list", "--porcelain"])).not.toContain("preview");
    expect(git(root, ["status", "--porcelain"])).toBe("");
  });

  it("cleanPreviews: removes previews a stopped Studio left behind", async () => {
    const root = await newApp();
    const sha = git(root, ["rev-parse", "HEAD"]);
    const dir = await addPreviewWorktree(root, sha);
    await cleanPreviews(root);
    expect(existsSync(dir)).toBe(false);
    expect(git(root, ["worktree", "list", "--porcelain"])).not.toContain("preview");
  });

  it("addPreviewWorktree: refuses anything but a full commit id", async () => {
    const root = await newApp();
    await expect(addPreviewWorktree(root, "HEAD")).rejects.toThrow(/commit id/);
    await expect(addPreviewWorktree(root, "--help")).rejects.toThrow(/commit id/);
  });
});
