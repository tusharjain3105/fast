// PRD-154 step 5 (FR5): `bun create fast` asks "Build in Studio or in the terminal?" after the
// name. --studio and --terminal choose without asking; a run that is not a terminal session
// takes the terminal path, unchanged.

import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { STUDIO_BASE_COMMIT as CLI_BASE_COMMIT } from "../../cli/src/studio/fresh-app";
import { STUDIO_BASE_COMMIT } from "../scaffold";
import { type Answer, answerPrompts } from "./answer-prompts";
import {
  CREATE_FAST,
  fixtureHome,
  fixtureStarters,
  record,
  type Recorded,
  TERMINAL_RUNS,
} from "./entry-runs";

const GOLDEN = JSON.parse(
  readFileSync(join(import.meta.dir, "fixtures", "terminal-runs.json"), "utf8"),
) as Record<string, { code: number; stdout: string }>;

const BUILD_WHERE = "Build in Studio or in the terminal?";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function gitEnv(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
}

function gitOut(dir: string, args: string[]): string {
  const run = Bun.spawnSync(["git", ...args], { cwd: dir, env: gitEnv() });
  return run.stdout.toString().trim();
}

async function runIn(
  args: string[],
  input: { target?: string; pty?: boolean; answers?: Answer[]; failStep?: string } = {},
): Promise<{ code: number; output: string; app: string }> {
  const work = mkdtempSync(join(tmpdir(), "fast-entry-"));
  dirs.push(work);
  const cwd = join(work, "cwd");
  mkdirSync(cwd);
  const env = {
    ...gitEnv(),
    FAST_HOME: fixtureHome(),
    FAST_STARTERS_DIR: fixtureStarters(work),
    NO_COLOR: "1",
  };
  if (input.failStep) {
    writeFileSync(
      join(work, "bun"),
      [
        "#!/bin/sh",
        'echo "setup step: $*"',
        'if [ "$*" = "$FAIL_STEP" ]; then exit 23; fi',
        "exit 0",
      ].join("\n"),
      { mode: 0o755 },
    );
  }
  const command = [process.execPath, CREATE_FAST, input.target ?? "app", ...args];
  // A pseudo-terminal, so create-fast sees an interactive session. Python's pty works with a
  // piped stdin on macOS and Linux alike, where `script` wants a terminal of its own.
  const argv = input.pty
    ? [
        "python3",
        "-c",
        "import os, pty, sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))",
        ...command,
      ]
    : command;
  const proc = Bun.spawn(argv, {
    cwd,
    env: input.failStep
      ? { ...env, PATH: work + ":" + process.env.PATH, FAIL_STEP: input.failStep }
      : env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), 50_000);
  // Under the pty, stdin stays open until the run exits, as it did before answers waited.
  const [out, err] = await Promise.all([
    answerPrompts(proc.stdout, proc.stdin, input.answers ?? [], { end: input.pty !== true }),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  clearTimeout(timer);
  if (input.pty) await proc.stdin.end();
  return { code, output: `${out}${err}`, app: join(cwd, input.target ?? "app") };
}

describe("create-fast setup failures", () => {
  for (const mode of ["--studio", "--terminal"]) {
    for (const step of ["install", "run types"]) {
      it(`${mode} stops when bun ${step} fails`, async () => {
        const args = mode === "--studio" ? [mode] : [mode, "--yes", "--no-git"];
        const { code, output, app } = await runIn(args, { failStep: step });
        expect(code).toBe(23);
        expect(output).toContain(`bun ${step} failed`);
        expect(output).not.toContain("Project created!");
        if (step === "install") expect(output).not.toContain("setup step: run types");
        if (mode === "--studio") expect(existsSync(join(app, ".git"))).toBe(false);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// The terminal path is today's, byte for byte
// ---------------------------------------------------------------------------

describe("create-fast entry: the terminal path is unchanged", () => {
  for (const run of TERMINAL_RUNS) {
    it(`${run.id}: no flag and --terminal print what they printed before the question existed`, async () => {
      const plain: Recorded = await record(run);
      const terminal: Recorded = await record(run, { extraArgs: ["--terminal"] });
      const golden = GOLDEN[run.id];
      expect(plain.code).toBe(golden?.code ?? -1);
      expect(plain.stdout).toBe(golden?.stdout ?? "");
      expect(terminal.code).toBe(plain.code);
      expect(terminal.stdout).toBe(plain.stdout);
      expect(terminal.files).toEqual(plain.files);
      expect(plain.stdout).not.toContain("Build in Studio");
    }, 60_000);
  }
});

// ---------------------------------------------------------------------------
// --studio: the base app, committed once, and the command that opens Studio
// ---------------------------------------------------------------------------

describe("create-fast entry: --studio", () => {
  it("writes the base app, commits it once and prints the fast studio --open command", async () => {
    const { code, output, app } = await runIn(["--studio", "--no-install"]);
    expect(code).toBe(0);
    expect(output).not.toContain("Build in Studio or in the terminal?");
    expect(output).toContain("  cd app\n  bun install\n  bunx fast studio --open\n");
    expect(output).not.toContain("bun run dev");
    // Studio's base: Tailwind, SEO and deploy files, no database or admin area.
    expect(existsSync(join(app, "routes", "global.css"))).toBe(true);
    expect(existsSync(join(app, "Dockerfile"))).toBe(true);
    expect(existsSync(join(app, "db"))).toBe(false);
    expect(existsSync(join(app, "routes", "admin"))).toBe(false);
    const pkg = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.check).toBe("fast types && tsc --noEmit");
    expect(gitOut(app, ["rev-list", "--count", "HEAD"])).toBe("1");
    expect(gitOut(app, ["log", "-1", "--format=%s"])).toBe(STUDIO_BASE_COMMIT);
    expect(gitOut(app, ["branch", "--show-current"])).toBe("main");
    expect(gitOut(app, ["status", "--porcelain"])).toBe("");
  }, 60_000);

  it("names the commit Studio looks for", () => {
    expect(STUDIO_BASE_COMMIT).toBe(CLI_BASE_COMMIT);
  });

  for (const [args, message] of [
    [["--studio", "--terminal"], "--studio and --terminal cannot be used together."],
    [["--studio", "--db"], "--db is a terminal choice"],
    [["--studio", "--yes"], "--yes is a terminal choice"],
    [["--studio", "--template", "blog"], "--template is a terminal choice"],
    [["--studio", "--no-git"], "Studio keeps its checkpoints in git"],
  ] as const) {
    it(`${args.join(" ")}: refuses and creates nothing`, async () => {
      const { code, output, app } = await runIn([...args]);
      expect(code).toBe(1);
      expect(output).toContain(message);
      expect(existsSync(app)).toBe(false);
    }, 30_000);
  }
});

// ---------------------------------------------------------------------------
// In a terminal session the question is asked after the name
// ---------------------------------------------------------------------------

describe("create-fast entry: the question in a terminal", () => {
  it("Enter picks Studio", async () => {
    const { code, output, app } = await runIn(["--no-install"], {
      pty: true,
      answers: [{ question: BUILD_WHERE, keys: "\r" }],
    });
    expect(output).toContain("Build in Studio or in the terminal?");
    expect(code).toBe(0);
    expect(output).toContain("bunx fast studio --open");
    expect(gitOut(app, ["log", "-1", "--format=%s"])).toBe(STUDIO_BASE_COMMIT);
  }, 60_000);

  it("the terminal goes on to today's questions", async () => {
    const { code, output, app } = await runIn(["--no-git", "--no-install"], {
      pty: true,
      // The terminal, a template, the first one, deploy files yes.
      answers: [
        { question: BUILD_WHERE, keys: "\x1b[B\r" },
        { question: "How do you want to start?", keys: "\r" },
        { question: "Which template?", keys: "\r" },
        { question: "Add deployment files", keys: "\r" },
      ],
    });
    expect(output).toContain("Build in Studio or in the terminal?");
    expect(output).toContain("How do you want to start?");
    expect(code).toBe(0);
    expect(output).toContain("Title blog template");
    expect(existsSync(join(app, ".git"))).toBe(false);
  }, 60_000);

  it("a flag that answers a terminal question skips it", async () => {
    const { code, output } = await runIn(
      ["--db", "--no-tailwind", "--no-auth", "--no-seo", "--no-deploy", "--no-git", "--no-install"],
      {
        pty: true,
      },
    );
    expect(code).toBe(0);
    expect(output).not.toContain("Build in Studio or in the terminal?");
  }, 60_000);
});

describe("create-fast nested targets", () => {
  for (const mode of ["--studio", "--terminal"]) {
    it(mode + " keeps the directory path out of the package name", async () => {
      const { app, code, output } = await runIn(
        [mode, "--no-install", ...(mode === "--terminal" ? ["--yes", "--no-git"] : [])],
        { target: "apps/desk" },
      );
      expect(code).toBe(0);
      expect(JSON.parse(readFileSync(join(app, "package.json"), "utf8")).name).toBe("desk");
      expect(output).toContain("cd apps/desk");
    });
  }
});
