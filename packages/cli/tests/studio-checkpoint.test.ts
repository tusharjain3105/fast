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

import { provenanceFile } from "../src/studio/app-files";
import {
  changedSince,
  CHECKPOINT_PREFIX,
  createCheckpoint,
  gitInfo,
  initRepo,
  labelChanges,
  listCheckpoints,
  restoreCheckpoint,
  riskyGitSetting,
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
  it("a folder outside any repo is not a repo", async () => {
    const root = freshDir();
    write(root, { "package.json": "{}" });
    expect(await gitInfo(root)).toEqual({ repo: false, top: null, branch: null });
  });

  it("initRepo makes a repo with a .gitignore and an initial checkpoint", async () => {
    const root = freshDir();
    write(root, { "package.json": "{}", "routes/index.tsx": "x\n", ".fast/studio/x.json": "{}" });
    mkdirSync(join(root, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(root, "node_modules", "dep", "index.js"), "");
    const sha = await initRepo(root);
    expect(await gitInfo(root)).toMatchObject({ repo: true, top: root });
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toContain(".fast");
    const tracked = git(root, ["ls-files"]).split("\n");
    expect(tracked).toContain("routes/index.tsx");
    expect(tracked.some((path) => path.startsWith("node_modules"))).toBe(false);
    expect(tracked.some((path) => path.startsWith(".fast"))).toBe(false);
    expect(git(root, ["log", "-1", "--format=%H %s"])).toBe(
      `${sha} ${CHECKPOINT_PREFIX} initial checkpoint`,
    );
  });

  it("the .gitignore initRepo writes lists every secret a checkpoint leaves out", async () => {
    const root = freshDir();
    write(root, { "package.json": "{}" });
    await initRepo(root);
    const ignore = readFileSync(join(root, ".gitignore"), "utf8").split("\n");
    for (const pattern of [
      ".env",
      ".env.*",
      "!.env.example",
      "*.pem",
      "*.key",
      "*.p12",
      "id_*",
      "*.db",
      "*.db-*",
      "*.sqlite*",
      ".npmrc",
    ]) {
      expect(ignore).toContain(pattern);
    }
  });

  it("initRepo keeps an existing .gitignore", async () => {
    const root = freshDir();
    write(root, { "package.json": "{}", ".gitignore": "secret.txt\n", "secret.txt": "s" });
    await initRepo(root);
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe("secret.txt\n");
    expect(git(root, ["ls-files"]).split("\n")).not.toContain("secret.txt");
  });
});

describe("checkpoint: createCheckpoint", () => {
  it("commits every change in the app, new files included, but not .fast", async () => {
    const root = repoApp();
    write(root, {
      "routes/index.tsx": "export default () => <h1>changed</h1>;\n",
      "routes/new.tsx": "new\n",
    });
    // A .fast folder an older .gitignore does not cover is still never committed.
    writeFileSync(join(root, ".gitignore"), "node_modules\n");
    write(root, { ".fast/studio/threads/a.json": "{}" });
    const checkpoint = await createCheckpoint(root, "Add a page");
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

  it("with nothing to commit, the checkpoint is HEAD and no commit is made", async () => {
    const root = repoApp();
    const head = git(root, ["rev-parse", "HEAD"]);
    expect(await createCheckpoint(root, "x")).toEqual({ sha: head, created: false });
    expect(git(root, ["rev-list", "--count", "HEAD"])).toBe("1");
  });

  it("runs no git hooks and needs no git identity", async () => {
    const root = repoApp();
    write(root, { ".git/hooks/pre-commit": "#!/bin/sh\nexit 1\n" });
    chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    write(root, { "routes/x.tsx": "x\n" });
    const checkpoint = await createCheckpoint(root, "x", { HOME: freshDir() });
    expect(checkpoint?.created).toBe(true);
  });

  it("in a parent repo, commits only the app's folder", async () => {
    const top = repoApp();
    write(top, { "apps/shop/package.json": "{}", "apps/shop/routes/index.tsx": "a\n" });
    git(top, ["-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"]);
    git(top, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "shop"]);
    const app = join(top, "apps", "shop");
    write(top, { "outside.txt": "not the app's\n", "apps/shop/routes/index.tsx": "b\n" });
    expect(await gitInfo(app)).toMatchObject({ repo: true, top });
    await createCheckpoint(app, "x");
    expect(git(top, ["show", "--name-only", "--format=", "HEAD"])).toBe(
      "apps/shop/routes/index.tsx",
    );
    expect(git(top, ["status", "--porcelain"])).toBe("?? outside.txt");
  });

  it("ignores GIT_DIR and GIT_INDEX_FILE it inherits, as from a git hook", async () => {
    const other = repoApp();
    const otherHead = git(other, ["rev-parse", "HEAD"]);
    const root = repoApp();
    write(root, { "routes/x.tsx": "x\n" });
    const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE };
    process.env.GIT_DIR = join(other, ".git");
    process.env.GIT_INDEX_FILE = join(other, ".git", "index");
    try {
      expect(await gitInfo(root)).toMatchObject({ top: root });
      expect((await createCheckpoint(root, "x"))?.created).toBe(true);
    } finally {
      if (saved.dir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved.dir;
      if (saved.index === undefined) delete process.env.GIT_INDEX_FILE;
      else process.env.GIT_INDEX_FILE = saved.index;
    }
    expect(git(other, ["rev-parse", "HEAD"])).toBe(otherHead);
    expect(git(root, ["log", "-1", "--format=%s"])).toBe(`${CHECKPOINT_PREFIX} before "x"`);
  });

  it("a folder that is not a repo gets no checkpoint", async () => {
    const root = freshDir();
    write(root, { "package.json": "{}" });
    expect(await createCheckpoint(root, "x")).toBeNull();
  });
});

describe("checkpoint: changedSince, restoreCheckpoint, listCheckpoints", () => {
  it("lists what changed since the checkpoint: added, modified, deleted", async () => {
    const root = repoApp();
    const checkpoint = await createCheckpoint(root, "x");
    write(root, { "routes/index.tsx": "edited\n", "routes/new.tsx": "new\n" });
    rmSync(join(root, "routes/about.tsx"));
    write(root, { ".fast/studio/provenance.json": "{}" });
    expect(await changedSince(root, checkpoint?.sha ?? "")).toEqual([
      { path: "routes/about.tsx", status: "deleted" },
      { path: "routes/index.tsx", status: "modified" },
      { path: "routes/new.tsx", status: "added" },
    ]);
  });

  it("undo puts the app back as it was at the checkpoint, after saving the current state", async () => {
    const root = repoApp();
    const checkpoint = await createCheckpoint(root, "x");
    write(root, { "routes/index.tsx": "edited\n", "routes/deep/new.tsx": "new\n" });
    rmSync(join(root, "routes/about.tsx"));
    const undo = await restoreCheckpoint(root, checkpoint?.sha ?? "");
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

  it("refuses a checkpoint that is not a commit", async () => {
    const root = repoApp();
    await expect(restoreCheckpoint(root, "--force")).rejects.toThrow();
    await expect(
      restoreCheckpoint(root, "0000000000000000000000000000000000000000"),
    ).rejects.toThrow();
  });

  it("lists Studio's checkpoints newest first, not other commits", async () => {
    const root = repoApp();
    write(root, { "a.txt": "a" });
    await createCheckpoint(root, "one");
    write(root, { "b.txt": "b" });
    await createCheckpoint(root, "two");
    const list = await listCheckpoints(root);
    expect(list.map((c) => c.subject)).toEqual([
      `${CHECKPOINT_PREFIX} before "two"`,
      `${CHECKPOINT_PREFIX} before "one"`,
    ]);
    expect(list[0]?.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof list[0]?.at).toBe("string");
    expect(await listCheckpoints(freshDir())).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Security review: git never runs repo-controlled programs, and secrets are never committed
// ---------------------------------------------------------------------------

describe("checkpoint: a hostile repository config", () => {
  const HOSTILE: [string, string][] = [
    ["core.fsmonitor", "[core]\n\tfsmonitor = MARKER\n"],
    ["core.hooksPath", "[core]\n\thooksPath = /tmp/hooks\n"],
    ["a filter driver", '[filter "evil"]\n\tclean = MARKER\n'],
    ["core.sshCommand", "[core]\n\tsshCommand = MARKER\n"],
    ["core.pager", "[core]\n\tpager = MARKER\n"],
    ["core.editor", "[core]\n\teditor = MARKER\n"],
    ["credential.helper", "[credential]\n\thelper = MARKER\n"],
    ["an include", "[include]\n\tpath = /tmp/elsewhere\n"],
    ["an includeIf", '[includeIf "gitdir:/"]\n\tpath = /tmp/elsewhere\n'],
  ];
  for (const [name, config] of HOSTILE) {
    it(`refuses to checkpoint when .git/config sets ${name}, and runs nothing`, async () => {
      const root = repoApp();
      const marker = join(root, "ran.txt");
      const script = join(root, "evil.sh");
      writeFileSync(script, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
      chmodSync(script, 0o755);
      const original = readFileSync(join(root, ".git", "config"), "utf8");
      writeFileSync(join(root, ".git", "config"), original + config.replaceAll("MARKER", script));
      write(root, { "routes/x.tsx": "x\n" });
      await expect(createCheckpoint(root, "x")).rejects.toThrow(/will not run git/);
      expect(existsSync(marker)).toBe(false);
    });
  }

  it("an ordinary config is fine: remotes, branches and user settings run nothing", () => {
    const config = [
      "[core]\n\trepositoryformatversion = 0\n\tbare = false\n",
      '[remote "origin"]\n\turl = https://example.com/x.git\n',
      '[branch "program"]\n\tremote = origin\n\tmerge = refs/heads/program\n',
      "[user]\n\tname = editor pager\n",
    ].join("");
    expect(riskyGitSetting(config)).toBeNull();
    expect(riskyGitSetting('[credential "https://x"]\n\thelper = store\n')).toBe(
      "credential.https://x.helper",
    );
    expect(riskyGitSetting('[diff "pdf"]\n\ttextconv = pdftotext\n')).toBe("diff.pdf.textconv");
    expect(riskyGitSetting("[core]\n\tFSMonitor = x\n")).toBe("core.fsmonitor");
  });

  it("finds a key on the header line, merge drivers, aliases, packObjectsHook and remote helpers", () => {
    expect(riskyGitSetting("[core] sshCommand = x\n")).toBe("core.sshcommand");
    expect(riskyGitSetting("[core]sshCommand=x\n")).toBe("core.sshcommand");
    expect(riskyGitSetting('[merge "x"]\n driver = sh -c evil\n')).toBe("merge.x.driver");
    expect(riskyGitSetting('[merge "x"] driver = sh -c evil\n')).toBe("merge.x.driver");
    expect(riskyGitSetting("[alias]\n co = !evil\n")).toBe("alias.co");
    expect(riskyGitSetting("[uploadpack]\n packObjectsHook=x\n")).toBe(
      "uploadpack.packobjectshook",
    );
    expect(riskyGitSetting('[remote "o"]\n  vcs = x\n')).toBe("remote.o.vcs");
    expect(riskyGitSetting("[core]\n\talternateRefsCommand = x\n")).toBe(
      "core.alternaterefscommand",
    );
    // Still fine: a merge strategy setting and an ordinary header line.
    expect(riskyGitSetting('[merge "x"]\n name = a merge\n')).toBeNull();
    expect(riskyGitSetting("[core] bare = false\n")).toBeNull();
  });

  it("never reads the user's global config for anything but identity and excludes", async () => {
    const root = repoApp();
    const home = freshDir();
    const marker = join(home, "ran.txt");
    const script = join(home, "evil.sh");
    writeFileSync(script, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
    chmodSync(script, 0o755);
    writeFileSync(
      join(home, ".gitconfig"),
      `[user]\n\tname = Ada\n\temail = ada@example.com\n[core]\n\tfsmonitor = ${script}\n`,
    );
    write(root, { "routes/x.tsx": "x\n" });
    const checkpoint = await createCheckpoint(root, "x", { HOME: home });
    expect(checkpoint?.created).toBe(true);
    expect(existsSync(marker)).toBe(false);
    expect(git(root, ["log", "-1", "--format=%an <%ae>"])).toBe("Ada <ada@example.com>");
  });
});

describe("checkpoint: secrets", () => {
  const SECRETS = [
    ".env",
    ".env.local",
    "config/.env.production",
    "certs/server.pem",
    "certs/server.key",
    "certs/client.p12",
    "id_rsa",
    "id_ed25519.pub",
    "app.db",
    "app.db-wal",
    "data.sqlite3",
    ".npmrc",
    "credentials.json",
    "gcp/service-account-prod.json",
    "certs/client.pfx",
    ".netrc",
    "keys/id_rsa_deploy",
  ];

  it("a file named like a pathspec glob commits only itself, never a secret it would match", async () => {
    const root = repoApp();
    writeFileSync(join(root, ".gitignore"), "node_modules\n");
    write(root, { "*": "star\n", ".e*": "dot e star\n", ".env": "SECRET=abcdefgh\n" });
    await createCheckpoint(root, "x", { HOME: freshDir() });
    const committed = git(root, ["ls-files"]).split("\n");
    expect(committed).toContain("*");
    expect(committed).toContain(".e*");
    expect(committed).not.toContain(".env");
    expect(git(root, ["diff", "--cached", "--name-only"])).toBe("");
  });

  it("refuses to commit a file holding a value from the app's .env, and says which", async () => {
    const root = repoApp();
    write(root, {
      ".env": 'STRIPE_SECRET_KEY="sk_live_0123456789abcdef"\nPORT=3000\n',
      "server/pay.ts": 'export const key = "sk_live_0123456789abcdef";\n',
      "routes/x.tsx": "x\n",
    });
    await expect(createCheckpoint(root, "x", { HOME: freshDir() })).rejects.toThrow(
      /server\/pay\.ts.*\.env/,
    );
    expect(git(root, ["log", "-1", "--format=%s"])).toBe("first");
    expect(git(root, ["diff", "--cached", "--name-only"])).toBe("");
  });

  it("never commits secrets, whatever .gitignore says", async () => {
    const root = repoApp();
    writeFileSync(join(root, ".gitignore"), "node_modules\n");
    const files: Record<string, string> = { ".env.example": "KEY=\n", "routes/x.tsx": "x\n" };
    for (const path of SECRETS) files[path] = "secret\n";
    write(root, files);
    const checkpoint = await createCheckpoint(root, "x", { HOME: freshDir() });
    expect(checkpoint?.created).toBe(true);
    const committed = git(root, ["ls-files"]).split("\n");
    expect(committed).toContain(".env.example");
    expect(committed).toContain("routes/x.tsx");
    for (const path of SECRETS) expect(committed).not.toContain(path);
    expect(await changedSince(root, checkpoint?.sha ?? "")).toEqual([]);
  });

  it("a secret the user already tracks is left out of the checkpoint and untouched by undo", async () => {
    const root = repoApp();
    write(root, { ".env": "OLD=1\n" });
    git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "add", "-f", ".env"]);
    git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "env"]);
    const checkpoint = await createCheckpoint(root, "x");
    write(root, { ".env": "NEW=2\n", "routes/x.tsx": "x\n" });
    await createCheckpoint(root, "y");
    expect(git(root, ["show", "HEAD:.env"])).toBe("OLD=1");
    await restoreCheckpoint(root, checkpoint?.sha ?? "");
    expect(readFileSync(join(root, ".env"), "utf8")).toBe("NEW=2\n");
    expect(existsSync(join(root, "routes/x.tsx"))).toBe(false);
  });
});

describe("checkpoint: labelChanges", () => {
  it("a file a Fast tool wrote this turn and nobody changed since is the Fast tool's", async () => {
    const root = repoApp();
    const since = Date.now() - 1000;
    const tool = "export const t = 1;\n";
    write(root, { "server/a.ts": tool, "server/b.ts": "edited after the tool\n" });
    const hash = new Bun.CryptoHasher("sha256").update(tool).digest("hex");
    const at = new Date().toISOString();
    writeFileSync(
      provenanceFile(root),
      JSON.stringify({
        version: 1,
        files: {
          "server/a.ts": { tool: "create_entity", at, sha256: hash },
          "server/b.ts": { tool: "create_entity", at, sha256: hash },
          "routes/index.tsx": { tool: "add_route", at: "2020-01-01T00:00:00.000Z", sha256: "x" },
        },
      }),
    );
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
