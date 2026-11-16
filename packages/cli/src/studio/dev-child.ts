// PRD-154 FR1: `fast studio` runs the app's `fast dev` as a child process and keeps it running.
// A crash is retried after a delay that doubles each time (capped), and the doubling resets once
// a run has stayed up for a while, so a typo that breaks the app does not spin the CPU and a
// fixed app comes back quickly.

import type { Subprocess } from "bun";

import { type DevError, findLastError, type OutputLine } from "./last-error";

export type DevChildState = "stopped" | "starting" | "running" | "backoff";

export interface DevChildStatus {
  state: DevChildState;
  pid: number | null;
  /** The dev server's address on loopback, once it has printed it. */
  url: string | null;
  /** Restarts after an exit Studio did not ask for. */
  restarts: number;
  lastExit: { code: number | null; signal: string | null; at: number } | null;
  /** The delay before the next start, while in backoff. */
  backoffMs: number | null;
}

export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  /** A run that lasted this long resets the delay to baseMs. */
  stableMs: number;
}

export interface DevChildOptions {
  root: string;
  command: string[];
  env?: Record<string, string | undefined>;
  backoff?: BackoffOptions;
  onLine?: (line: string, stream: "stdout" | "stderr") => void;
  onChange?: (status: DevChildStatus) => void;
}

export interface DevChild {
  start(): void;
  stop(): Promise<void>;
  status(): DevChildStatus;
  lines(): OutputLine[];
  lastError(): DevError | null;
}

const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 500, maxMs: 10_000, stableMs: 10_000 };
const KEPT_LINES = 500;
const READY_LINE = /Server active at http:\/\/[^:\s]+:(\d+)/;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/** Signals a dev server's whole process group (it leads one); quiet when it is gone. */
export function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is gone already.
  }
}

export function createDevChild(options: DevChildOptions): DevChild {
  const backoff = options.backoff ?? DEFAULT_BACKOFF;
  const kept: OutputLine[] = [];
  let status: DevChildStatus = {
    state: "stopped",
    pid: null,
    url: null,
    restarts: 0,
    lastExit: null,
    backoffMs: null,
  };
  let proc: Subprocess | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopping = false;
  let failures = 0;

  function update(patch: Partial<DevChildStatus>): void {
    status = { ...status, ...patch };
    options.onChange?.(status);
  }

  function keep(text: string, stream: "stdout" | "stderr"): void {
    const clean = text.replace(ANSI, "");
    kept.push({ text: clean, at: Date.now() });
    if (kept.length > KEPT_LINES) kept.splice(0, kept.length - KEPT_LINES);
    options.onLine?.(text, stream);
    const port = READY_LINE.exec(clean)?.[1];
    if (port !== undefined && proc !== null) {
      update({ state: "running", url: `http://127.0.0.1:${port}` });
    }
  }

  async function pump(
    stream: ReadableStream<Uint8Array>,
    name: "stdout" | "stderr",
  ): Promise<void> {
    const decoder = new TextDecoder();
    let buffered = "";
    for await (const chunk of stream) {
      buffered += decoder.decode(chunk, { stream: true });
      let newline = buffered.indexOf("\n");
      while (newline !== -1) {
        keep(buffered.slice(0, newline), name);
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf("\n");
      }
    }
    if (buffered !== "") keep(buffered, name);
  }

  function spawn(): void {
    timer = null;
    const startedAt = Date.now();
    const child = Bun.spawn(options.command, {
      cwd: options.root,
      env: { ...process.env, ...options.env },
      // Its own process group, so stopping it reaches what it started: a sandboxed dev server
      // runs under sandbox-launcher.ts, a shell and sandbox-exec.
      detached: true,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    proc = child;
    update({ state: "starting", pid: child.pid, url: null, backoffMs: null });
    const reading = Promise.all([
      pump(child.stdout as ReadableStream<Uint8Array>, "stdout"),
      pump(child.stderr as ReadableStream<Uint8Array>, "stderr"),
    ]);
    void child.exited.then(async (code) => {
      // Whatever it left in its group (the sandboxed server, when its launcher was killed) goes
      // too, so a restart never finds the old one still holding on.
      signalGroup(child.pid, "SIGKILL");
      // Every line the child printed is kept before its exit is reported.
      await Promise.race([reading.catch(() => {}), Bun.sleep(2_000)]);
      proc = null;
      const lastExit = { code, signal: child.signalCode ?? null, at: Date.now() };
      if (stopping) {
        update({ state: "stopped", pid: null, url: null, lastExit });
        return;
      }
      if (Date.now() - startedAt >= backoff.stableMs) failures = 0;
      const delay = Math.min(backoff.maxMs, backoff.baseMs * 2 ** failures);
      failures += 1;
      update({ state: "backoff", pid: null, url: null, lastExit, backoffMs: delay });
      timer = setTimeout(() => {
        if (stopping) return;
        status = { ...status, restarts: status.restarts + 1 };
        spawn();
      }, delay);
    });
  }

  return {
    start(): void {
      if (proc !== null || timer !== null) return;
      stopping = false;
      spawn();
    },
    async stop(): Promise<void> {
      stopping = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      const running = proc;
      if (running === null) {
        update({ state: "stopped", pid: null, url: null, backoffMs: null });
        return;
      }
      signalGroup(running.pid, "SIGTERM");
      const killed = await Promise.race([
        running.exited.then(() => true),
        Bun.sleep(5_000).then(() => false),
      ]);
      if (!killed) signalGroup(running.pid, "SIGKILL");
      await running.exited;
      // The exit handler reports "stopped" once the output is drained.
      while (status.state !== "stopped") await Bun.sleep(5);
    },
    status: () => status,
    lines: () => [...kept],
    lastError: () => findLastError(kept, options.root),
  };
}
