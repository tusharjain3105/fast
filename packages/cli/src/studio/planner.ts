// PRD-154 FR6: one describe-first planning turn. Studio runs the user's own `claude` headless
// in the app folder with the read-only planning argv, sends the prompt on stdin, and takes the
// single JSON result's structured output, validated against the plan schema. The description
// goes to that local process and nowhere else.

import type { Subprocess } from "bun";

import { buildPlanningArgv } from "./claude-argv";
import { turnEnv } from "./claude-bridge";
import { type ClaudePlan, validatePlan } from "./ui/onboarding/plan";

export type PlanningOutcome =
  | { ok: true; plan: ClaudePlan; costUsd: number | null; durationMs: number | null }
  | { ok: false; error: string };

export interface PlanningTurnOptions {
  bin: string;
  root: string;
  prompt: string;
  /** 2 for the first turn; later turns may have no questions left. */
  minQuestions: number;
  /** Entities the app has already, for a re-describe that returns only new ones. */
  knownEntities?: readonly string[];
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
}

export interface RunningPlanningTurn {
  stop(): void;
  done: Promise<PlanningOutcome>;
}

const OUTPUT_MAX = 2 * 1024 * 1024;
const STDERR_KEPT = 2_000;
const STOP_GRACE_MS = 2_000;
const ERRORS_SHOWN = 5;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The last JSON object line of the output: Claude Code prints one result object. */
function lastJson(stdout: string): Json | null {
  const lines = stdout.trim().split("\n").reverse();
  for (const line of lines) {
    try {
      const value = JSON.parse(line) as unknown;
      if (isObject(value)) return value;
    } catch {
      // Not this line.
    }
  }
  try {
    const value = JSON.parse(stdout) as unknown;
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

export function parsePlanningOutput(
  stdout: string,
  options: { minQuestions: number; knownEntities?: readonly string[] },
): PlanningOutcome {
  const result = lastJson(stdout);
  if (result === null) return { ok: false, error: "claude printed no JSON result" };
  if (result.is_error === true) {
    const text = typeof result.result === "string" ? result.result : "";
    return { ok: false, error: text || "claude ended with an error" };
  }
  let candidate: unknown = result.structured_output;
  if (candidate === undefined && typeof result.result === "string") {
    try {
      candidate = JSON.parse(result.result) as unknown;
    } catch {
      return { ok: false, error: "claude's answer was not a JSON plan" };
    }
  }
  const validated = validatePlan(candidate, {
    minQuestions: options.minQuestions,
    knownEntities: options.knownEntities,
    lenient: true,
  });
  if (!validated.ok) {
    const shown = validated.errors.slice(0, ERRORS_SHOWN).join("; ");
    const more =
      validated.errors.length > ERRORS_SHOWN
        ? ` (and ${validated.errors.length - ERRORS_SHOWN} more)`
        : "";
    return { ok: false, error: `the plan did not match the schema: ${shown}${more}` };
  }
  return {
    ok: true,
    plan: validated.plan,
    costUsd: typeof result.total_cost_usd === "number" ? result.total_cost_usd : null,
    durationMs: typeof result.duration_ms === "number" ? result.duration_ms : null,
  };
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is gone already.
  }
}

export function runPlanningTurn(options: PlanningTurnOptions): RunningPlanningTurn {
  const proc: Subprocess<"pipe", "pipe", "pipe"> = Bun.spawn(
    buildPlanningArgv({ bin: options.bin }),
    {
      cwd: options.root,
      detached: true,
      env: { ...turnEnv(), ...options.env },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  proc.stdin.write(options.prompt);
  void proc.stdin.end();

  let stopped = false;
  let timedOut = false;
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

  const reading = (async (): Promise<string> => {
    let out = "";
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout) {
      if (out.length < OUTPUT_MAX) out += decoder.decode(chunk, { stream: true });
    }
    return out;
  })();
  const readingErr = (async (): Promise<string> => {
    let err = "";
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) {
      err = (err + decoder.decode(chunk, { stream: true })).slice(-STDERR_KEPT);
    }
    return err.trim();
  })();

  const done = (async (): Promise<PlanningOutcome> => {
    const code = await proc.exited;
    if (timer !== null) clearTimeout(timer);
    signalGroup(proc.pid, "SIGKILL");
    const [stdout, stderr] = await Promise.all([reading, readingErr]);
    if (timedOut) {
      const seconds = Math.round((options.timeoutMs ?? 0) / 1000);
      return { ok: false, error: `planning timed out after ${seconds} s and was stopped` };
    }
    if (stopped) return { ok: false, error: "planning was stopped" };
    if (stdout.trim() === "") {
      return { ok: false, error: stderr || `claude exited with code ${code} and no result` };
    }
    return parsePlanningOutput(stdout, {
      minQuestions: options.minQuestions,
      knownEntities: options.knownEntities,
    });
  })();

  return { stop, done };
}
