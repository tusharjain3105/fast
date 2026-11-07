import { afterAll, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { PROVENANCE_FILE } from "../src/studio/app-files";
import {
  changedSince,
  CHECKPOINT_PREFIX,
  createCheckpoint,
  gitInfo,
  initRepo,
  labelChanges,
  listCheckpoints,
  restoreCheckpoint,
} from "../src/studio/checkpoint";

// FAST_STUDIO_GIT_TMP puts the throwaway repos somewhere else (outside /private/tmp on a
// machine whose sandbox treats it specially); the OS temp folder otherwise.
const BASE = process.env.FAST_STUDIO_GIT_TMP ?? tmpdir();
const dirs: string[] = [];

/** The environment without GIT_*: a git hook running this suite sets GIT_DIR and GIT_INDEX_FILE. */
function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
}

function git(cwd: string, args: string[]): string {
  const run = Bun.spawnSync(["git", "-C", cwd, ...args], {
    env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0" },
  });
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
  const dir = realpathSync(mkdtempSync(join(BASE, "fast-studio-git-")));
  dirs.push(dir);
  return dir;
}

/** An app that is its own git repo with one commit. */
function repoApp(): string {
  const root = freshDir();
  write(root, {
    "package.json": "{}",
    ".gitignore": "node_modules\n.fast\n",
    "routes/index.tsx": "export default () => <h1>home</h1>;\n",
    "routes/about.tsx": "export default () => <h1>about</h1>;\n",
  });
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"]);
  git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first"]);
  return root;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: a git checkpoint before each Claude turn, and undo to it
// ---------------------------------------------------------------------------

describe("checkpoint: gitInfo and initRepo", () => {
  it("a folder outside any repo is not a repo", () => {
    const root = freshDir();
    write(root, { "package.json": "{}" });
    expect(gitInfo(root)).toEqual({ repo: false, top: null, branch: null });
  });

  it("initRepo makes a repo with a .gitignore and an initial checkpoint", () => {
    const root = freshDir();
    write(root, { "package.json": "{}", "routes/index.tsx": "x\n", ".fast/studio/x.json": "{}" });
    mkdirSync(join(root, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(root, "node_modules", "dep", "index.js"), "");
    const sha = initRepo(root);
    expect(gitInfo(root)).toMatchObject({ repo: true, top: root });
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toContain(".fast");
    const tracked = git(root, ["ls-files"]).split("\n");
    expect(tracked).toContain("routes/index.tsx");
    expect(tracked.some((path) => path.startsWith("node_modules"))).toBe(false);
    expect(tracked.some((path) => path.startsWith(".fast"))).toBe(false);
    expect(git(root, ["log", "-1", "--format=%H %s"])).toBe(
      `${sha} ${CHECKPOINT_PREFIX} initial checkpoint`,
    );
  });

  it("initRepo keeps an existing .gitignore", () => {
    const root = freshDir();
    write(root, { "package.json": "{}", ".gitignore": "secret.txt\n", "secret.txt": "s" });
    initRepo(root);
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe("secret.txt\n");
    expect(git(root, ["ls-files"]).split("\n")).not.toContain("secret.txt");
  });
});

describe("checkpoint: createCheckpoint", () => {
  it("commits every change in the app, new files included, but not .fast", () => {
    const root = repoApp();
    write(root, {
      "routes/index.tsx": "export default () => <h1>changed</h1>;\n",
      "routes/new.tsx": "new\n",
    });
    // A .fast folder an older .gitignore does not cover is still never committed.
    writeFileSync(join(root, ".gitignore"), "node_modules\n");
    write(root, { ".fast/studio/threads/a.json": "{}" });
    const checkpoint = createCheckpoint(root, "Add a page");
    expect(checkpoint?.created).toBe(true);
    expect(git(root, ["log", "-1", "--format=%s"])).toBe(
      `${CHECKPOINT_PREFIX} before "Add a page"`,
    );
    expect(git(root, ["show", "--name-only", "--format=", "HEAD"]).split("\n").sort()).toEqual([
      ".gitignore",
      "routes/index.tsx",
      "routes/new.tsx",
    ]);
    expect(git(root, ["status", "--porcelain", "--", "routes"])).toBe("");
  });

  it("with nothing to commit, the checkpoint is HEAD and no commit is made", () => {
    const root = repoApp();
    const head = git(root, ["rev-parse", "HEAD"]);
    expect(createCheckpoint(root, "x")).toEqual({ sha: head, created: false });
    expect(git(root, ["rev-list", "--count", "HEAD"])).toBe("1");
  });

  it("runs no git hooks and needs no git identity", () => {
    const root = repoApp();
    write(root, { ".git/hooks/pre-commit": "#!/bin/sh\nexit 1\n" });
    chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    write(root, { "routes/x.tsx": "x\n" });
    const checkpoint = createCheckpoint(root, "x", { HOME: freshDir() });
    expect(checkpoint?.created).toBe(true);
  });

  it("in a parent repo, commits only the app's folder", () => {
    const top = repoApp();
    write(top, { "apps/shop/package.json": "{}", "apps/shop/routes/index.tsx": "a\n" });
    git(top, ["-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"]);
    git(top, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "shop"]);
    const app = join(top, "apps", "shop");
    write(top, { "outside.txt": "not the app's\n", "apps/shop/routes/index.tsx": "b\n" });
    expect(gitInfo(app)).toMatchObject({ repo: true, top });
    createCheckpoint(app, "x");
    expect(git(top, ["show", "--name-only", "--format=", "HEAD"])).toBe(
      "apps/shop/routes/index.tsx",
    );
    expect(git(top, ["status", "--porcelain"])).toBe("?? outside.txt");
  });

  it("ignores GIT_DIR and GIT_INDEX_FILE it inherits, as from a git hook", () => {
    const other = repoApp();
    const otherHead = git(other, ["rev-parse", "HEAD"]);
    const root = repoApp();
    write(root, { "routes/x.tsx": "x\n" });
    const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE };
    process.env.GIT_DIR = join(other, ".git");
    process.env.GIT_INDEX_FILE = join(other, ".git", "index");
    try {
      expect(gitInfo(root)).toMatchObject({ top: root });
      expect(createCheckpoint(root, "x")?.created).toBe(true);
    } finally {
      if (saved.dir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved.dir;
      if (saved.index === undefined) delete process.env.GIT_INDEX_FILE;
      else process.env.GIT_INDEX_FILE = saved.index;
    }
    expect(git(other, ["rev-parse", "HEAD"])).toBe(otherHead);
    expect(git(root, ["log", "-1", "--format=%s"])).toBe(`${CHECKPOINT_PREFIX} before "x"`);
  });

  it("a folder that is not a repo gets no checkpoint", () => {
    const root = freshDir();
    write(root, { "package.json": "{}" });
    expect(createCheckpoint(root, "x")).toBeNull();
  });
});

describe("checkpoint: changedSince, restoreCheckpoint, listCheckpoints", () => {
  it("lists what changed since the checkpoint: added, modified, deleted", () => {
    const root = repoApp();
    const checkpoint = createCheckpoint(root, "x");
    write(root, { "routes/index.tsx": "edited\n", "routes/new.tsx": "new\n" });
    rmSync(join(root, "routes/about.tsx"));
    write(root, { ".fast/studio/provenance.json": "{}" });
    expect(changedSince(root, checkpoint?.sha ?? "")).toEqual([
      { path: "routes/about.tsx", status: "deleted" },
      { path: "routes/index.tsx", status: "modified" },
      { path: "routes/new.tsx", status: "added" },
    ]);
  });

  it("undo puts the app back as it was at the checkpoint, after saving the current state", () => {
    const root = repoApp();
    const checkpoint = createCheckpoint(root, "x");
    write(root, { "routes/index.tsx": "edited\n", "routes/deep/new.tsx": "new\n" });
    rmSync(join(root, "routes/about.tsx"));
    const undo = restoreCheckpoint(root, checkpoint?.sha ?? "");
    expect(readFileSync(join(root, "routes/index.tsx"), "utf8")).toBe(
      "export default () => <h1>home</h1>;\n",
    );
    expect(existsSync(join(root, "routes/about.tsx"))).toBe(true);
    expect(existsSync(join(root, "routes/deep/new.tsx"))).toBe(false);
    expect(undo.files.map((f) => f.path)).toEqual([
      "routes/about.tsx",
      "routes/deep/new.tsx",
      "routes/index.tsx",
    ]);
    // The undone work is itself a checkpoint, so the undo can be undone.
    expect(undo.saved).not.toBeNull();
    expect(git(root, ["show", `${undo.saved}:routes/index.tsx`])).toBe("edited");
    expect(git(root, ["status", "--porcelain"])).toBe("");
  });

  it("refuses a checkpoint that is not a commit", () => {
    const root = repoApp();
    expect(() => restoreCheckpoint(root, "--force")).toThrow();
    expect(() => restoreCheckpoint(root, "0000000000000000000000000000000000000000")).toThrow();
  });

  it("lists Studio's checkpoints newest first, not other commits", () => {
    const root = repoApp();
    write(root, { "a.txt": "a" });
    createCheckpoint(root, "one");
    write(root, { "b.txt": "b" });
    createCheckpoint(root, "two");
    const list = listCheckpoints(root);
    expect(list.map((c) => c.subject)).toEqual([
      `${CHECKPOINT_PREFIX} before "two"`,
      `${CHECKPOINT_PREFIX} before "one"`,
    ]);
    expect(list[0]?.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof list[0]?.at).toBe("string");
    expect(listCheckpoints(freshDir())).toEqual([]);
  });
});

describe("checkpoint: labelChanges", () => {
  it("a file a Fast tool wrote this turn and nobody changed since is the Fast tool's", () => {
    const root = repoApp();
    const since = Date.now() - 1000;
    const tool = "export const t = 1;\n";
    write(root, { "server/a.ts": tool, "server/b.ts": "edited after the tool\n" });
    const hash = new Bun.CryptoHasher("sha256").update(tool).digest("hex");
    const at = new Date().toISOString();
    write(root, {
      [PROVENANCE_FILE]: JSON.stringify({
        version: 1,
        files: {
          "server/a.ts": { tool: "create_entity", at, sha256: hash },
          "server/b.ts": { tool: "create_entity", at, sha256: hash },
          "routes/index.tsx": { tool: "add_route", at: "2020-01-01T00:00:00.000Z", sha256: "x" },
        },
      }),
    });
    const labelled = labelChanges(
      root,
      [
        { path: "server/a.ts", status: "added" },
        { path: "server/b.ts", status: "added" },
        { path: "routes/index.tsx", status: "modified" },
        { path: "routes/gone.tsx", status: "deleted" },
      ],
      since,
    );
    expect(labelled).toEqual([
      { path: "server/a.ts", status: "added", by: "fast" },
      { path: "server/b.ts", status: "added", by: "fast-edited" },
      { path: "routes/index.tsx", status: "modified", by: "claude" },
      { path: "routes/gone.tsx", status: "deleted", by: "claude" },
    ]);
  });
});
