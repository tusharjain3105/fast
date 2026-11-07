// PRD-154 step 2: the user's own `claude` CLI, found on PATH and run headless once per turn.
// Studio holds no key and passes none: Claude Code uses whatever login the user has.

import { realpathSync } from "node:fs";
import { dirname } from "node:path";

import type { Subprocess } from "bun";

import { buildClaudeArgv } from "./claude-argv";
import { type BridgeEvent, createLineSplitter, parseStreamLine } from "./claude-stream";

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
  const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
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
}

export interface TurnOutcome {
  /** null when the process was stopped or ended without a result line. */
  exitCode: number | null;
  stopped: boolean;
  sawResult: boolean;
  /** The end of what claude printed on stderr, for an error message. */
  stderr: string;
}

export interface RunningTurn {
  pid: number;
  stop(): void;
  done: Promise<TurnOutcome>;
}

/** The real bun running Studio: a version manager's shim would run outside the sandbox's reach. */
function bunRuntime(): { bin: string; root: string } {
  const bin = dirname(realpathSync(process.execPath));
  return { bin, root: dirname(bin) };
}

/** PATH for a turn: the real bun first, then the system's own folders. */
export function turnPath(): string {
  return [bunRuntime().bin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":");
}

export function runClaudeTurn(options: TurnOptions): RunningTurn {
  const argv = buildClaudeArgv({
    bin: options.bin,
    mcpConfig: options.mcpConfig,
    sessionId: options.sessionId,
    resume: options.resume,
    readable: [bunRuntime().root],
  });
  const proc: Subprocess<"pipe", "pipe", "pipe"> = Bun.spawn(argv, {
    cwd: options.root,
    env: { ...process.env, PATH: turnPath(), ...options.env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(options.prompt);
  void proc.stdin.end();

  let stopped = false;
  let sawResult = false;
  const splitter = createLineSplitter((line) => {
    for (const event of parseStreamLine(line, { root: options.root })) {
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

  const done = (async (): Promise<TurnOutcome> => {
    const code = await proc.exited;
    await Promise.allSettled([reading, readingErr]);
    return { exitCode: stopped ? null : code, stopped, sawResult, stderr: stderr.trim() };
  })();

  return {
    pid: proc.pid,
    stop(): void {
      if (stopped || proc.exitCode !== null) return;
      stopped = true;
      proc.kill("SIGTERM");
      const force = setTimeout(() => {
        if (proc.exitCode === null) proc.kill("SIGKILL");
      }, STOP_GRACE_MS);
      void proc.exited.then(() => clearTimeout(force));
    },
    done,
  };
}
