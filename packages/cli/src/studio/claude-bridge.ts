// PRD-154 step 2: the user's own `claude` CLI, found on PATH and run headless once per turn.
// Studio holds no key and passes none: Claude Code uses whatever login the user has.

import { mkdirSync, readlinkSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Subprocess } from "bun";

import { buildClaudeArgv } from "./claude-argv";
import { type BridgeEvent, createLineSplitter, parseStreamLine } from "./claude-stream";
import { createValueRedactor, envFileValues } from "./redact";

export type ClaudeAvailability =
  | { state: "missing" }
  | { state: "logged-out"; version: string | null }
  | { state: "ready"; version: string | null; authMethod: string | null };

const STDERR_KEPT = 4_000;
const STOP_GRACE_MS = 3_000;

export function findClaude(path: string | undefined = process.env.PATH): string | null {
  return Bun.which("claude", { PATH: path ?? "" });
}

async function runQuietly(
  argv: string[],
  timeoutMs: number,
): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(argv, { env: turnEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  clearTimeout(timer);
  return { code, out };
}

/** Whether `claude` is installed and logged in, from `claude --version` and `claude auth status`. */
export async function detectClaude(bin: string | null = findClaude()): Promise<ClaudeAvailability> {
  if (bin === null) return { state: "missing" };
  let version: string | null = null;
  try {
    const run = await runQuietly([bin, "--version"], 10_000);
    if (run.code !== 0) return { state: "missing" };
    version = run.out.trim().split(/\s+/)[0] ?? null;
  } catch {
    return { state: "missing" };
  }
  try {
    const run = await runQuietly([bin, "auth", "status", "--json"], 15_000);
    const status = JSON.parse(run.out) as { loggedIn?: unknown; authMethod?: unknown };
    if (status.loggedIn !== true) return { state: "logged-out", version };
    return {
      state: "ready",
      version,
      authMethod: typeof status.authMethod === "string" ? status.authMethod : null,
    };
  } catch {
    return { state: "logged-out", version };
  }
}

export interface TurnOptions {
  bin: string;
  root: string;
  mcpConfig: string;
  sessionId: string;
  resume: boolean;
  prompt: string;
  onEvent(event: BridgeEvent): void;
  env?: Record<string, string | undefined>;
  /** Stops the turn after this long. */
  timeoutMs?: number;
  systemPrompt?: string;
}

export interface TurnOutcome {
  /** null when the process was stopped or ended without a result line. */
  exitCode: number | null;
  stopped: boolean;
  /** Stopped because it ran past its timeout. */
  timedOut: boolean;
  sawResult: boolean;
  /** The end of what claude printed on stderr, for an error message. */
  stderr: string;
}

export interface RunningTurn {
  pid: number;
  /** Ends the turn: its process group gets SIGTERM, then SIGKILL after a grace period. */
  stop(): void;
  /** For exit handlers: SIGKILL to the whole group, at once. */
  kill(): void;
  done: Promise<TurnOutcome>;
}

/** Signals a whole process group: claude, its MCP server and every command it started. */
function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is gone already.
  }
}

/** The real bun running Studio: a version manager's shim would run outside the sandbox's reach. */
function bunRuntime(): { bin: string; root: string } {
  const bin = dirname(realpathSync(process.execPath));
  return { bin, root: dirname(bin) };
}

/**
 * A folder holding `node` as a link to the same bun, owned by this user: a script with a node
 * shebang (tsc) then runs inside the sandbox without a separate node install.
 */
function nodeShimDir(): string {
  const dir = join(tmpdir(), `fast-studio-${process.getuid?.() ?? "user"}`, "bin");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const link = join(dir, "node");
  const target = realpathSync(process.execPath);
  let current: string | null = null;
  try {
    current = readlinkSync(link);
  } catch {
    current = null;
  }
  if (!Object.is(current, target)) {
    rmSync(link, { force: true });
    symlinkSync(target, link);
  }
  return dir;
}

/** PATH for a turn: the real bun first, `node` as that bun, then the system's own folders. */
export function turnPath(): string {
  return [bunRuntime().bin, nodeShimDir(), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":");
}

// What a turn's claude process inherits from Studio: enough to find its own login and config,
// and Claude's own auth when the user set it, never the cloud, git, npm or app secrets Studio
// itself may have been started with.
const PASSED_ENV = [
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
  // To reach the API at all behind a corporate proxy or TLS inspection.
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
];

export function turnEnv(
  source: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of PASSED_ENV) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  env.PATH = turnPath();
  // Claude Code removes its own credentials from the environment of the commands it runs.
  env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = "1";
  return env;
}

export function runClaudeTurn(options: TurnOptions): RunningTurn {
  const argv = buildClaudeArgv({
    bin: options.bin,
    mcpConfig: options.mcpConfig,
    sessionId: options.sessionId,
    resume: options.resume,
    readable: [bunRuntime().root, nodeShimDir()],
    systemPrompt: options.systemPrompt,
  });
  const proc: Subprocess<"pipe", "pipe", "pipe"> = Bun.spawn(argv, {
    cwd: options.root,
    // Its own process group, so Stop reaches what it started, not just claude itself.
    detached: true,
    env: { ...turnEnv(), ...options.env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(options.prompt);
  void proc.stdin.end();

  let stopped = false;
  let timedOut = false;
  let sawResult = false;
  // Sandboxed commands read the app's .env, so their output can hold its values; Studio's UI and
  // saved threads never do. Read once: the turn cannot write .env.
  const redact = createValueRedactor(envFileValues(options.root));
  const splitter = createLineSplitter((line) => {
    for (const event of parseStreamLine(line, { root: options.root, redact })) {
      if (event.type === "result") sawResult = true;
      options.onEvent(event);
    }
  });
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) splitter.push(decoder.decode(chunk, { stream: true }));
    splitter.end();
  })();
  let stderr = "";
  const readingErr = (async (): Promise<void> => {
    const errDecoder = new TextDecoder();
    for await (const chunk of proc.stderr) {
      stderr = (stderr + errDecoder.decode(chunk, { stream: true })).slice(-STDERR_KEPT);
    }
  })();

  function stop(): void {
    if (stopped || proc.exitCode !== null) return;
    stopped = true;
    signalGroup(proc.pid, "SIGTERM");
    const force = setTimeout(() => signalGroup(proc.pid, "SIGKILL"), STOP_GRACE_MS);
    void proc.exited.then(() => clearTimeout(force));
  }

  const timer =
    options.timeoutMs === undefined
      ? null
      : setTimeout(() => {
          timedOut = true;
          stop();
        }, options.timeoutMs);

  const done = (async (): Promise<TurnOutcome> => {
    const code = await proc.exited;
    if (timer !== null) clearTimeout(timer);
    // Whatever the turn left running (a server a command started) ends with it.
    signalGroup(proc.pid, "SIGKILL");
    await Promise.allSettled([reading, readingErr]);
    return {
      exitCode: stopped ? null : code,
      stopped,
      timedOut,
      sawResult,
      stderr: redact(stderr).trim(),
    };
  })();

  return {
    pid: proc.pid,
    stop,
    kill(): void {
      stopped = true;
      signalGroup(proc.pid, "SIGKILL");
    },
    done,
  };
}
