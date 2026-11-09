import { afterAll, describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildPlanningArgv,
  PLANNING_SYSTEM_PROMPT,
  PLANNING_TOOLS,
  planningDeniedTools,
  planningSettings,
} from "../src/studio/claude-argv";
import { parsePlanningOutput, runPlanningTurn } from "../src/studio/planner";
import { PLAN_JSON_SCHEMA } from "../src/studio/ui/onboarding/plan";

const FAKE = join(import.meta.dir, "fixtures", "claude-stream", "fake-claude.ts");
const RECORDED = join(import.meta.dir, "fixtures", "claude-plan", "collectibles.json");
const dirs: string[] = [];

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function valuesOf(argv: string[], flag: string): string[] {
  const at = argv.indexOf(flag);
  if (at === -1) return [];
  const rest = argv.slice(at + 1);
  const end = rest.findIndex((arg) => arg.startsWith("--"));
  return end === -1 ? rest : rest.slice(0, end);
}

/** A `claude` that runs the fake with these environment variables. */
function fakeBin(env: Record<string, string> = {}): string {
  const dir = temp("fast-plan-bin-");
  const bin = join(dir, "claude");
  const exports = Object.entries(env)
    .map(([key, value]) => `export ${key}='${value}'\n`)
    .join("");
  writeFileSync(bin, `#!/bin/sh\n${exports}exec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(bin, 0o755);
  return bin;
}

// ---------------------------------------------------------------------------
// PRD-154 step 3 (FR6): the planning turn reads, never writes or runs anything
// ---------------------------------------------------------------------------

describe("claude-argv: buildPlanningArgv", () => {
  const argv = buildPlanningArgv({ bin: "/usr/local/bin/claude" });

  it("print mode, one JSON result, validated against the plan schema", () => {
    expect(argv[0]).toBe("/usr/local/bin/claude");
    expect(argv).toContain("-p");
    expect(valuesOf(argv, "--output-format")).toEqual(["json"]);
    expect(JSON.parse(valuesOf(argv, "--json-schema")[0] ?? "null")).toEqual(PLAN_JSON_SCHEMA);
  });

  it("offers only the read-only built-in tools: no Write, Edit, Bash or web", () => {
    expect(PLANNING_TOOLS).toEqual(["Read", "Glob", "Grep"]);
    expect(valuesOf(argv, "--tools")).toEqual(["Read,Glob,Grep"]);
    const allowed = valuesOf(argv, "--allowedTools");
    expect(allowed).toEqual(["Read(./**)", "Glob", "Grep"]);
    for (const tool of allowed) expect(tool).not.toMatch(/^(Bash|Edit|Write|Web|mcp__)/);
  });

  it("denies every writing, running and fetching tool by name, and Studio's own files", () => {
    const denied = valuesOf(argv, "--disallowedTools");
    expect(denied).toEqual(planningDeniedTools());
    for (const tool of [
      "Bash",
      "Edit",
      "Write",
      "NotebookEdit",
      "WebFetch",
      "WebSearch",
      "Task",
      "Read(.fast/studio/**)",
      "Read(.env*)",
    ]) {
      expect(denied).toContain(tool);
    }
  });

  it("loads no MCP server, no user or project settings and no session to resume", () => {
    expect(argv).not.toContain("--mcp-config");
    expect(argv).toContain("--strict-mcp-config");
    expect(valuesOf(argv, "--setting-sources")).toEqual([""]);
    expect(argv).toContain("--no-session-persistence");
    expect(argv).not.toContain("--resume");
    expect(valuesOf(argv, "--permission-mode")).toEqual(["dontAsk"]);
    expect(valuesOf(argv, "--permission-prompts")).toEqual(["none"]);
    expect(argv).toContain("--disable-slash-commands");
    expect(argv).not.toContain("--dangerously-skip-permissions");
  });

  it("passes Studio's planning settings: hooks off, writes denied, nothing outside the folder", () => {
    const settings = JSON.parse(valuesOf(argv, "--settings")[0] ?? "{}") as {
      disableAllHooks: boolean;
      permissions: Record<string, unknown>;
    };
    expect(settings).toEqual(planningSettings() as typeof settings);
    expect(settings.disableAllHooks).toBe(true);
    expect(settings.permissions.defaultMode).toBe("dontAsk");
    expect(settings.permissions.deny).toEqual(planningDeniedTools());
    expect(settings.permissions.blockReadsOutsideWorkingDirectories).toBe(true);
    expect(settings.permissions.blockWritesOutsideWorkingDirectories).toBe(true);
    expect(settings.permissions.disableBypassPermissionsMode).toBe("disable");
  });

  it("the prompt is not on the command line; the system prompt says it only plans", () => {
    expect(valuesOf(argv, "--append-system-prompt")).toEqual([PLANNING_SYSTEM_PROMPT]);
    expect(PLANNING_SYSTEM_PROMPT).toContain("Do not write");
  });
});

describe("planner: parsePlanningOutput", () => {
  it("reads the structured output of a --output-format json result", () => {
    const out = readFileSync(RECORDED, "utf8");
    const parsed = parsePlanningOutput(out, { minQuestions: 2 });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.plan.category).toBe("marketplace");
    expect(parsed.costUsd).toBeGreaterThan(0);
  });

  it("falls back to the result text when structured_output is missing", () => {
    const plan = JSON.parse(readFileSync(RECORDED, "utf8")).structured_output as unknown;
    const out = JSON.stringify({ type: "result", is_error: false, result: JSON.stringify(plan) });
    expect(parsePlanningOutput(out, { minQuestions: 2 }).ok).toBe(true);
  });

  it("an error result, garbage or an invalid plan is a failure naming why", () => {
    const failed = parsePlanningOutput(
      JSON.stringify({ type: "result", is_error: true, result: "Credit balance is too low" }),
      { minQuestions: 2 },
    );
    expect(failed).toEqual({ ok: false, error: "Credit balance is too low" });
    expect(parsePlanningOutput("not json", { minQuestions: 2 })).toEqual({
      ok: false,
      error: "claude printed no JSON result",
    });
    const invalid = parsePlanningOutput(
      JSON.stringify({ type: "result", is_error: false, structured_output: { appName: "x" } }),
      { minQuestions: 2 },
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain("message: missing");
  });
});

describe("planner: runPlanningTurn against a fake claude", () => {
  it("sends the prompt on stdin, runs in the folder, and returns the validated plan", async () => {
    const root = temp("fast-plan-root-");
    const log = join(root, "..", `${root.split("/").pop()}.log`);
    dirs.push(log);
    const run = runPlanningTurn({
      bin: fakeBin({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_PLAN: RECORDED }),
      root,
      prompt: "A marketplace for trading collectibles, with live bidding.",
      minQuestions: 2,
    });
    const outcome = await run.done;
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.plan.appName.length).toBeGreaterThan(0);
    const call = JSON.parse(readFileSync(log, "utf8").trim()) as {
      argv: string[];
      stdin: string;
      env: Record<string, string>;
    };
    expect(call.stdin).toBe("A marketplace for trading collectibles, with live bidding.");
    expect(call.argv).toContain("--json-schema");
    expect(call.argv.join(" ")).not.toContain("collectibles");
    // The minimal environment of every Studio turn.
    expect(Object.keys(call.env).filter((key) => key.startsWith("GIT_"))).toEqual([]);
    expect(call.env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it("an invalid plan from claude is a failure, not a plan", async () => {
    const root = temp("fast-plan-root-");
    const bad = join(root, "..", `${root.split("/").pop()}-bad.json`);
    dirs.push(bad);
    writeFileSync(bad, JSON.stringify({ type: "result", structured_output: { appName: 1 } }));
    const outcome = await runPlanningTurn({
      bin: fakeBin({ FAKE_CLAUDE_PLAN: bad }),
      root,
      prompt: "x",
      minQuestions: 2,
    }).done;
    expect(outcome.ok).toBe(false);
  });

  it("a claude that exits without output is a failure with its stderr", async () => {
    const root = temp("fast-plan-root-");
    const outcome = await runPlanningTurn({
      bin: fakeBin({ FAKE_CLAUDE_PLAN_FAIL: "1" }),
      root,
      prompt: "x",
      minQuestions: 2,
    }).done;
    expect(outcome).toEqual({ ok: false, error: "fake claude: no plan today" });
  });

  it("a turn past its timeout is stopped and says so", async () => {
    const root = temp("fast-plan-root-");
    const outcome = await runPlanningTurn({
      bin: fakeBin({ FAKE_CLAUDE_PLAN: RECORDED, FAKE_CLAUDE_HANG: "1" }),
      root,
      prompt: "x",
      minQuestions: 2,
      timeoutMs: 300,
    }).done;
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("timed out");
  });
});
