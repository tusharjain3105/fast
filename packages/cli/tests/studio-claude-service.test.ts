import { afterAll, afterEach, describe, expect, it } from "bun:test";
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

import { type ClaudeService, createClaudeService } from "../src/studio/claude-service";
import type { Thread } from "../src/studio/threads";

const BASE = process.env.FAST_STUDIO_GIT_TMP ?? tmpdir();
const FAKE = join(import.meta.dir, "fixtures", "claude-stream", "fake-claude.ts");
const dirs: string[] = [];
let service: ClaudeService | null = null;

function freshDir(prefix: string): string {
  mkdirSync(BASE, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(BASE, prefix)));
  dirs.push(dir);
  return dir;
}

/** A `claude` on its own folder that runs the fake, with its options baked into the script. */
function fakeClaude(env: Record<string, string> = {}): { bin: string; log: string } {
  const dir = freshDir("fast-fake-claude-");
  const log = join(dir, "calls.jsonl");
  const exports = Object.entries({ FAKE_CLAUDE_LOG: log, ...env })
    .map(([key, value]) => `export ${key}=${JSON.stringify(value)}`)
    .join("\n");
  const bin = join(dir, "claude");
  writeFileSync(
    bin,
    `#!/bin/sh\n${exports}\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`,
  );
  chmodSync(bin, 0o755);
  return { bin, log };
}

function app(withGit: boolean): string {
  const root = freshDir("fast-studio-claude-app-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "shop" }));
  writeFileSync(join(root, ".gitignore"), "node_modules\n.fast\n");
  mkdirSync(join(root, "routes"));
  writeFileSync(join(root, "routes", "index.tsx"), "export default () => <h1>home</h1>;\n");
  // What the supervisor writes for Claude Code; the fake never reads it.
  mkdirSync(join(root, ".fast", "studio"), { recursive: true });
  writeFileSync(join(root, ".fast", "studio", "mcp.json"), '{ "mcpServers": {} }\n');
  if (withGit) {
    const git = (args: string[]): void => {
      // Without GIT_*: a git hook running this suite would aim git at the repo being committed.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
      );
      Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: root,
        env,
      });
    };
    git(["init", "-q", "-b", "main"]);
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "first"]);
  }
  return root;
}

interface Call {
  argv: string[];
  stdin: string;
  env: Record<string, string>;
}

function calls(log: string): Call[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Call);
}

async function settled(svc: ClaudeService, threadId: string): Promise<Thread> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const thread = svc.getThread(threadId);
    if (thread !== null && thread.turns.at(-1)?.status !== "running") return thread;
    if (Date.now() > deadline) throw new Error(`turn did not finish: ${JSON.stringify(thread)}`);
    await Bun.sleep(25);
  }
}

function start(
  root: string,
  bin: string | null,
  turnTimeoutMs?: number,
): { svc: ClaudeService; sent: unknown[] } {
  const sent: unknown[] = [];
  const svc = createClaudeService({
    root,
    mcpConfig: join(root, ".fast", "studio", "mcp.json"),
    broadcast: (message) => sent.push(message),
    findBin: () => bin,
    turnTimeoutMs,
  });
  service = svc;
  return { svc, sent };
}

async function childPid(file: string): Promise<number> {
  const deadline = Date.now() + 10_000;
  while (!existsSync(file) || readFileSync(file, "utf8") === "") {
    if (Date.now() > deadline) throw new Error("the fake claude started no child");
    await Bun.sleep(25);
  }
  return Number(readFileSync(file, "utf8"));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  await service?.shutdown();
  service = null;
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: a turn runs the user's claude, streams into the thread, checkpoints and undoes
// ---------------------------------------------------------------------------

describe("claude-service: availability", () => {
  it("reports a missing claude, and refuses a turn without running anything", async () => {
    const { svc } = start(app(true), null);
    expect(await svc.availability()).toEqual({ state: "missing" });
    const answer = await svc.send({ threadId: null, prompt: "hi", context: null });
    expect(answer).toMatchObject({ ok: false, status: 409 });
    expect(svc.listThreads()).toEqual([]);
  });

  it("reports a logged-out claude", async () => {
    const { bin } = fakeClaude({ FAKE_CLAUDE_STATE: "logged-out" });
    const { svc } = start(app(true), bin);
    expect(await svc.availability()).toEqual({ state: "logged-out", version: "9.9.9" });
  });
});

describe("claude-service: a turn", () => {
  it("streams the recorded turn into a new thread, labelled, with a checkpoint and changed files", async () => {
    const root = app(true);
    writeFileSync(join(root, "routes", "index.tsx"), "uncommitted work\n");
    const { bin, log } = fakeClaude({ FAKE_CLAUDE_WRITE: "routes/hello.tsx" });
    const { svc, sent } = start(root, bin);
    const answer = await svc.send({ threadId: null, prompt: "Add posts", context: null });
    expect(answer.ok).toBe(true);
    const threadId = (answer as { threadId: string }).threadId;
    const thread = await settled(svc, threadId);
    expect(thread.title).toBe("Add posts");
    expect(thread.started).toBe(true);
    const turn = thread.turns[0];
    expect(turn?.status).toBe("done");
    const tools = turn?.items.filter((item) => item.type === "tool") ?? [];
    expect(tools.map((t) => (t.type === "tool" ? [t.tool, t.label, t.ok] : []))).toEqual([
      ["create_entity", "Fast tool", true],
      ["Write", "Claude", true],
      ["Bash", "Claude", true],
      ["Bash", "Claude", false],
    ]);
    expect(turn?.result).toMatchObject({ ok: true, denied: [{ tool: "Bash" }] });
    // The uncommitted edit went into the checkpoint, so only Claude's file is this turn's.
    expect(turn?.checkpoint?.created).toBe(true);
    expect(turn?.files).toEqual([{ path: "routes/hello.tsx", status: "added", by: "claude" }]);
    const [call] = calls(log);
    expect(call?.stdin).toBe("Add posts");
    expect(call?.argv).toContain("--session-id");
    expect(call?.argv).toContain(thread.sessionId);
    expect(sent.some((m) => (m as { type: string }).type === "thread")).toBe(true);
    expect(svc.listThreads()).toHaveLength(1);
  });

  it("a value from the app's .env never reaches the UI or the saved thread", async () => {
    const root = app(true);
    // A phrase of the recorded turn's text stands in for a secret a command printed.
    const secret = "Post entity with Fast";
    writeFileSync(join(root, ".env"), `SOME_SECRET="${secret}"\nSHORT=yes\n`);
    const { bin } = fakeClaude();
    const { svc, sent } = start(root, bin);
    const answer = (await svc.send({ threadId: null, prompt: "Add posts", context: null })) as {
      threadId: string;
    };
    const thread = await settled(svc, answer.threadId);
    expect(JSON.stringify(thread)).toContain("[redacted]");
    expect(JSON.stringify(thread)).not.toContain(secret);
    expect(JSON.stringify(sent)).not.toContain(secret);
    const saved = readFileSync(join(root, ".fast", "studio", "threads", `${answer.threadId}.json`));
    expect(saved.toString()).toContain("[redacted]");
    expect(saved.toString()).not.toContain(secret);
  });

  it("a second turn resumes the thread's session and carries the context first", async () => {
    const root = app(true);
    const { bin, log } = fakeClaude();
    const { svc } = start(root, bin);
    const first = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    await settled(svc, first.threadId);
    await svc.send({ threadId: first.threadId, prompt: "why so slow?", context: "Trace GET /x" });
    const thread = await settled(svc, first.threadId);
    expect(thread.turns).toHaveLength(2);
    expect(thread.turns[1]?.context).toBe("Trace GET /x");
    const second = calls(log)[1];
    expect(second?.argv).toContain("--resume");
    expect(second?.argv).not.toContain("--session-id");
    expect(second?.stdin).toBe("Trace GET /x\n\nwhy so slow?");
  });

  it("sandboxed checks can run bun: its folder is first on PATH and readable in the sandbox", async () => {
    const { bin, log } = fakeClaude();
    const { svc } = start(app(true), bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    await settled(svc, answer.threadId);
    const [call] = calls(log);
    const bunBin = dirname(realpathSync(process.execPath));
    const path = call?.env.PATH?.split(":") ?? [];
    expect(path[0]).toBe(bunBin);
    // Scripts with a node shebang (tsc) get the same bun as node.
    const shim = path[1] ?? "";
    expect(realpathSync(join(shim, "node"))).toBe(realpathSync(process.execPath));
    const settings = JSON.parse(
      call?.argv[(call?.argv.indexOf("--settings") ?? 0) + 1] ?? "{}",
    ) as {
      sandbox: { filesystem: { allowRead: string[] } };
    };
    expect(settings.sandbox.filesystem.allowRead).toEqual([dirname(bunBin), shim]);
  });

  it("claude gets a minimal environment: no cloud, git, npm or other secrets", async () => {
    const planted = {
      AWS_SECRET_ACCESS_KEY: "aws",
      GITHUB_TOKEN: "gh",
      NPM_TOKEN: "npm",
      GIT_DIR: "/elsewhere",
      STRIPE_SECRET_KEY: "sk",
      DATABASE_URL: "postgres://u:p@h/db",
      ANTHROPIC_API_KEY: "claude-own-key",
    };
    const saved = Object.fromEntries(Object.keys(planted).map((key) => [key, process.env[key]]));
    Object.assign(process.env, planted);
    try {
      const { bin, log } = fakeClaude();
      const { svc } = start(app(true), bin);
      const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
        threadId: string;
      };
      await settled(svc, answer.threadId);
      const env = calls(log)[0]?.env ?? {};
      // Set by the fake's own wrapper script and by the shell, not by Studio.
      const own = /^(FAKE_CLAUDE_|PWD$|OLDPWD$|SHLVL$|_$|__CF_USER_TEXT_ENCODING$)/;
      const allowed = new Set([
        "PATH",
        "HOME",
        "USER",
        "LOGNAME",
        "SHELL",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "TERM",
        "TMPDIR",
        "CLAUDE_CONFIG_DIR",
        "ANTHROPIC_API_KEY",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "NO_PROXY",
        "NODE_EXTRA_CA_CERTS",
        "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB",
      ]);
      const extra = Object.keys(env).filter((key) => !own.test(key) && !allowed.has(key));
      expect(extra).toEqual([]);
      // Claude's own key is Claude's auth; its Bash subprocesses get it scrubbed.
      expect(env.ANTHROPIC_API_KEY).toBe("claude-own-key");
      expect(env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe("1");
      expect(env.HOME).toBe(process.env.HOME ?? "");
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("a burst of events is written and broadcast a few times, not once per event", async () => {
    const { bin } = fakeClaude({ FAKE_CLAUDE_DELAY_MS: "0" });
    const { svc, sent } = start(app(true), bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    const thread = await settled(svc, answer.threadId);
    await Bun.sleep(300);
    const broadcasts = sent.filter((m) => (m as { type: string }).type === "thread");
    // Twelve events stream in; the first and last state always go out.
    expect(broadcasts.length).toBeLessThanOrEqual(5);
    const last = broadcasts.at(-1) as { thread: { turns: { status: string }[] } };
    expect(last.thread.turns[0]?.status).toBe("done");
    expect(thread.turns[0]?.items.length).toBe(6);
  });

  it("one turn at a time", async () => {
    const { bin } = fakeClaude({ FAKE_CLAUDE_HANG: "1" });
    const { svc } = start(app(true), bin);
    const first = await svc.send({ threadId: null, prompt: "one", context: null });
    expect(first.ok).toBe(true);
    expect(await svc.send({ threadId: null, prompt: "two", context: null })).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it("Stop kills the turn's process and marks it stopped", async () => {
    const { bin } = fakeClaude({ FAKE_CLAUDE_HANG: "1" });
    const { svc } = start(app(true), bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    await Bun.sleep(300);
    expect(svc.stop()).toBe(true);
    const thread = await settled(svc, answer.threadId);
    expect(thread.turns[0]?.status).toBe("stopped");
    expect(svc.running()).toBeNull();
  });

  it("Stop kills the turn's whole process tree, a command it started included", async () => {
    const pidFile = join(freshDir("fast-child-"), "pid");
    const { bin } = fakeClaude({ FAKE_CLAUDE_HANG: "1", FAKE_CLAUDE_CHILD: pidFile });
    const { svc } = start(app(true), bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    const child = await childPid(pidFile);
    expect(alive(child)).toBe(true);
    svc.stop();
    await settled(svc, answer.threadId);
    await Bun.sleep(200);
    expect(alive(child)).toBe(false);
  });

  it("a turn that runs past its timeout is stopped, its tree with it", async () => {
    const pidFile = join(freshDir("fast-child-"), "pid");
    const { bin } = fakeClaude({ FAKE_CLAUDE_HANG: "1", FAKE_CLAUDE_CHILD: pidFile });
    const { svc } = start(app(true), bin, 1_500);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    const child = await childPid(pidFile);
    const turn = (await settled(svc, answer.threadId)).turns[0];
    expect(turn?.status).toBe("stopped");
    expect(turn?.notes.join(" ")).toContain("timed out");
    await Bun.sleep(200);
    expect(alive(child)).toBe(false);
  });

  it("Studio exiting kills a running turn's tree", async () => {
    const pidFile = join(freshDir("fast-child-"), "pid");
    const { bin } = fakeClaude({ FAKE_CLAUDE_HANG: "1", FAKE_CLAUDE_CHILD: pidFile });
    const { svc } = start(app(true), bin);
    await svc.send({ threadId: null, prompt: "one", context: null });
    const child = await childPid(pidFile);
    svc.stopNow();
    await Bun.sleep(4_000);
    expect(alive(child)).toBe(false);
  });

  it("a repo whose config names a program is not checkpointed, runs nothing, and says why", async () => {
    const root = app(true);
    const marker = join(root, "ran.txt");
    const script = join(root, "evil.sh");
    writeFileSync(script, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
    chmodSync(script, 0o755);
    const config = join(root, ".git", "config");
    writeFileSync(config, `${readFileSync(config, "utf8")}[core]\n\tfsmonitor = ${script}\n`);
    writeFileSync(join(root, "routes", "index.tsx"), "changed\n");
    const { bin } = fakeClaude();
    const { svc } = start(root, bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    const turn = (await settled(svc, answer.threadId)).turns[0];
    expect(turn?.checkpoint).toBeNull();
    expect(turn?.notes.join(" ")).toContain("will not run git");
    expect(turn?.notes.join(" ")).toContain("core.fsmonitor");
    expect(existsSync(marker)).toBe(false);
  });

  it("an app that is not a git repo runs without a checkpoint and says so", async () => {
    const { bin } = fakeClaude({ FAKE_CLAUDE_WRITE: "routes/hello.tsx" });
    const { svc } = start(app(false), bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    const turn = (await settled(svc, answer.threadId)).turns[0];
    expect(turn?.checkpoint).toBeNull();
    expect(turn?.files).toEqual([]);
    expect(turn?.notes.join(" ")).toContain("not a git repository");
  });

  it("an error result is an error turn with Claude's message", async () => {
    const { bin } = fakeClaude({
      FAKE_CLAUDE_FIXTURE: join(import.meta.dir, "fixtures", "claude-stream", "error.jsonl"),
    });
    const { svc } = start(app(true), bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    const thread = await settled(svc, answer.threadId);
    expect(thread.turns[0]?.status).toBe("error");
    expect(thread.turns[0]?.error).toContain("Please run /login");
  });
});

describe("claude-service: undo and git", () => {
  it("undo puts the app back to the turn's checkpoint", async () => {
    const root = app(true);
    const { bin } = fakeClaude({ FAKE_CLAUDE_WRITE: "routes/hello.tsx" });
    const { svc } = start(root, bin);
    const answer = (await svc.send({ threadId: null, prompt: "one", context: null })) as {
      threadId: string;
    };
    await settled(svc, answer.threadId);
    expect(existsSync(join(root, "routes", "hello.tsx"))).toBe(true);
    const undo = await svc.undo(answer.threadId, 0);
    expect(undo).toMatchObject({ ok: true });
    expect(existsSync(join(root, "routes", "hello.tsx"))).toBe(false);
    const turn = svc.getThread(answer.threadId)?.turns[0];
    expect(turn?.undone).not.toBeNull();
    expect(await svc.undo(answer.threadId, 0)).toMatchObject({ ok: false, status: 409 });
  });

  it("git init on request, after which turns are checkpointed", async () => {
    const root = app(false);
    const { bin } = fakeClaude();
    const { svc } = start(root, bin);
    expect(await svc.git()).toMatchObject({ repo: false });
    expect(await svc.initGit()).toMatchObject({ ok: true });
    expect(await svc.git()).toMatchObject({ repo: true, top: root });
    expect((await svc.history()).length).toBe(1);
  });
});
