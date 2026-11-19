import { parseArgs } from "node:util";

import {
  againstFailed,
  compareAgainst,
  formatAgainst,
  formatLikeForLike,
  formatReference,
  INTERNAL_FRAMEWORKS,
  LIKE_FOR_LIKE,
  secureVariant,
} from "./against";
import { compareRuns, findBaseline, saveResult, scenarioKey } from "./compare";
import type { Baseline, Change } from "./compare";
import { captureMachine } from "./machine";
import { RESULT_SCHEMA_VERSION } from "./schema";
import type {
  BenchResult,
  Direction,
  LoadGuardResult,
  MetricResult,
  RunMode,
  ScenarioResult,
  Versioned,
} from "./schema";
import { summarize } from "./stats";

export type RuntimeName = "node" | "bun";

export interface MetricSpec {
  unit: string;
  better: Direction;
  /**
   * Fraction of the previous median a change must exceed as well as the spread.
   * Timing drifts between processes by more than one run's spread shows; byte
   * counts are exact and leave this at 0.
   */
  tolerance?: number;
}

interface ScenarioBase {
  name: string;
  framework: Versioned;
  /** Defaults to the process running the harness. */
  runtime?: Versioned;
  warmup: number;
  metrics: Record<string, MetricSpec>;
}

export interface MeasuredScenario extends ScenarioBase {
  iterations: number;
  /** Before the warmup, e.g. starting the server under test. */
  setup?: () => void | Promise<void>;
  /** After the last run, also when a run throws. */
  teardown?: () => void | Promise<void>;
  /** One iteration: returns one sample per declared metric. */
  run: () => Record<string, number> | Promise<Record<string, number>>;
}

/** Samples an outside tool took (js-framework-benchmark); `warmup` records the runs it did first. */
export interface ImportedScenario extends ScenarioBase {
  samples: Record<string, number[]>;
}

export type Scenario = MeasuredScenario | ImportedScenario;

export interface SuiteContext {
  only: string[];
  runtime: RuntimeName | null;
  /** Route names to keep (`--routes`); empty keeps all. Suites without routes ignore it. */
  routes?: string[];
  /** Connection levels to run (`--connections`); empty keeps the suite's defaults. */
  connections?: number[];
  /** Seconds per measured run (`--duration`); null keeps the suite's default. */
  durationSeconds?: number | null;
  /** False drops the batteries variants (`--no-batteries`). */
  batteries?: boolean;
  /** The rival of `--against`: the run is Fast against it alone. Null or absent otherwise. */
  against?: string | null;
  /** `--quick`: the suite's short form (server: 50 connections, short runs). */
  quick?: boolean;
  /** The run's output, for progress and conditions a suite reports as it goes. */
  log: (line: string) => void;
}

export interface RunConditions {
  mode: RunMode;
  overrides: Record<string, string>;
  environment: Record<string, string>;
  /** What a load guard read; saved with the run. */
  load?: LoadGuardResult;
  /** Why the run cannot be trusted, e.g. a busy machine. Such a run is printed, never saved. */
  invalid?: string[];
  /** Frameworks the suite dropped before measuring, each with why; the run exits 1. */
  excluded?: string[];
}

export interface Suite {
  name: string;
  /** Suites may skip work the filters exclude, e.g. not building a filtered-out framework. */
  scenarios: (context: SuiteContext) => Scenario[] | Promise<Scenario[]>;
  /** Read after scenarios(), so a suite can report what it loaded. Defaults: standard, none, none. */
  conditions?: () => Partial<RunConditions>;
  /** Framework names the suite can run; `--against` checks its rival against these. */
  frameworks?: string[];
}

export interface BenchArgs {
  suites: string[];
  only: string[];
  runtime: RuntimeName | null;
  routes: string[];
  connections: number[];
  durationSeconds: number | null;
  batteries: boolean;
  against: string | null;
  /** `--like-for-like`, with `--against`: also the Fast apps with security defaults off. */
  likeForLike: boolean;
  quick: boolean;
}

export interface RunBenchOptions {
  argv: string[];
  suites: Suite[];
  resultsDir: string;
  log: (line: string) => void;
  /** Where `git` is asked for the commit; defaults to the current directory. */
  cwd?: string;
}

function currentRuntime(): Versioned {
  if (typeof Bun !== "undefined") return { name: "bun", version: Bun.version };
  return { name: "node", version: process.versions.node };
}

export function parseBenchArgs(argv: string[]): BenchArgs {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      only: { type: "string" },
      runtime: { type: "string" },
      routes: { type: "string" },
      connections: { type: "string" },
      duration: { type: "string" },
      "no-batteries": { type: "boolean" },
      against: { type: "string" },
      quick: { type: "boolean" },
      "like-for-like": { type: "boolean" },
    },
  });
  if (values["like-for-like"] === true && values.against === undefined) {
    throw new Error(
      `--like-for-like adds a row to --against; without it, name ${LIKE_FOR_LIKE} in --only`,
    );
  }
  const against = values.against?.trim() ?? null;
  if (against !== null && (against.length === 0 || against === "fast")) {
    throw new Error(`--against takes the one framework to compare Fast with, got "${against}"`);
  }
  if (against !== null && values.only !== undefined) {
    throw new Error("--against picks the frameworks itself (fast and the rival); drop --only");
  }
  const others = positionals.filter((name) => name !== "server");
  if (against !== null && others.length > 0) {
    throw new Error(`--against runs the server suite only, got ${others.join(", ")}`);
  }
  const runtime = values.runtime ?? null;
  if (runtime !== null && runtime !== "node" && runtime !== "bun") {
    throw new Error(`--runtime must be node or bun, got "${runtime}"`);
  }
  const connections = splitList(values.connections).map((raw) =>
    positiveInteger(raw, "--connections"),
  );
  const durationSeconds =
    values.duration === undefined ? null : positiveInteger(values.duration, "--duration");
  return {
    suites: against !== null && positionals.length === 0 ? ["server"] : positionals,
    only: splitList(values.only),
    runtime,
    routes: splitList(values.routes),
    connections,
    durationSeconds,
    batteries: values["no-batteries"] !== true,
    against,
    likeForLike: values["like-for-like"] === true,
    quick: values.quick === true,
  };
}

function splitList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

function positiveInteger(raw: string, flag: string): number {
  const value = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${flag} takes positive whole numbers, got "${raw}"`);
  }
  return value;
}

function importedSamples(scenario: ImportedScenario): Map<string, number[]> {
  const samples = new Map<string, number[]>();
  for (const name of Object.keys(scenario.metrics)) {
    const list = scenario.samples[name];
    if (list === undefined || list.length === 0) {
      throw new Error(`scenario "${scenario.name}" has no imported samples for metric "${name}"`);
    }
    samples.set(name, list);
  }
  return samples;
}

async function measuredSamples(scenario: MeasuredScenario): Promise<Map<string, number[]>> {
  const samples = new Map<string, number[]>(
    Object.keys(scenario.metrics).map((name) => [name, []]),
  );
  if (!Number.isInteger(scenario.iterations) || scenario.iterations < 1) {
    throw new Error(
      `scenario "${scenario.name}": iterations must be at least 1, got ${scenario.iterations}`,
    );
  }
  await scenario.setup?.();
  try {
    for (let index = 0; index < scenario.warmup; index++) await scenario.run();
    for (let index = 0; index < scenario.iterations; index++) {
      const measured = await scenario.run();
      for (const [name, list] of samples) {
        const value = measured[name];
        if (value === undefined) {
          throw new Error(`scenario "${scenario.name}" did not report declared metric "${name}"`);
        }
        list.push(value);
      }
    }
  } finally {
    await scenario.teardown?.();
  }
  return samples;
}

export async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  const samples =
    "samples" in scenario ? importedSamples(scenario) : await measuredSamples(scenario);
  const metrics: Record<string, MetricResult> = {};
  for (const [name, spec] of Object.entries(scenario.metrics)) {
    metrics[name] = {
      unit: spec.unit,
      better: spec.better,
      tolerance: spec.tolerance ?? 0,
      ...summarize(samples.get(name) ?? []),
    };
  }
  return {
    scenario: scenario.name,
    framework: scenario.framework,
    runtime: scenario.runtime ?? currentRuntime(),
    warmup: scenario.warmup,
    metrics,
  };
}

export function captureCommit(cwd: string | undefined): BenchResult["commit"] {
  // Drop GIT_DIR, GIT_INDEX_FILE and friends: under a git hook they would point
  // at the repository running the hook, not the one at cwd.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd, env, stderr: "ignore" });
  if (head.exitCode !== 0) return { sha: null, dirty: false };
  const status = Bun.spawnSync(["git", "status", "--porcelain"], { cwd, env, stderr: "ignore" });
  return { sha: head.stdout.toString().trim(), dirty: status.stdout.toString().trim().length > 0 };
}

function formatNumber(value: number): string {
  return Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2);
}

function formatThreshold(change: Change): string {
  const source =
    change.thresholdSource === "tolerance"
      ? `tolerance ${Math.round(change.tolerance * 100)}%`
      : "spread";
  return `threshold ${formatNumber(change.threshold)}, ${source}`;
}

const STATUS_LABEL: Partial<Record<Change["status"], (change: Change) => string>> = {
  regression: () => "  REGRESSION",
  improvement: () => "  improved",
  drift: (change) => `  drift (within ${Math.round(change.tolerance * 100)}%)`,
};

// One line per key that differs, "none" where a side lacks it.
export function environmentDifferences(
  baseline: Record<string, string>,
  current: Record<string, string>,
): string[] {
  const keys = [...new Set([...Object.keys(baseline), ...Object.keys(current)])].sort();
  return keys
    .filter((key) => baseline[key] !== current[key])
    .map(
      (key) => `${key} ${baseline[key] ?? "none"} in the baseline, ${current[key] ?? "none"} now`,
    );
}

function formatScenario(
  scenario: ScenarioResult,
  changes: Change[],
  environmentNotes: string[],
  log: (line: string) => void,
): void {
  const label = `${scenario.scenario} [${scenario.framework.name} ${scenario.framework.version} / ${scenario.runtime.name} ${scenario.runtime.version}]`;
  log(`  ${label}`);
  if (environmentNotes.length > 0) {
    log(
      `    warning: environment differs from the baseline (${environmentNotes.join("; ")}), so a change here may not be Fast's`,
    );
  }
  for (const [name, metric] of Object.entries(scenario.metrics)) {
    const stats = `median ${formatNumber(metric.median)} ${metric.unit}, p95 ${formatNumber(metric.p95)}, spread ${formatNumber(metric.spread)}, n=${metric.samples}`;
    const change = changes.find(
      (candidate) =>
        candidate.scenario === scenario.scenario &&
        candidate.framework === scenario.framework.name &&
        candidate.runtime === scenario.runtime.name &&
        candidate.metric === name,
    );
    let suffix = "";
    if (change !== undefined && change.status !== "new") {
      const sign = change.delta > 0 ? "+" : "";
      suffix = `  ${sign}${formatNumber(change.delta)} vs last (${formatThreshold(change)})`;
      suffix += STATUS_LABEL[change.status]?.(change) ?? "";
    }
    log(`    ${name}: ${stats}${suffix}`);
  }
}

function environmentNotesFor(
  baseline: Baseline | null,
  scenario: ScenarioResult,
  environment: Record<string, string>,
): string[] {
  const before = baseline?.environments.get(scenarioKey(scenario));
  return before === undefined ? [] : environmentDifferences(before, environment);
}

interface SuiteOutcome {
  saved: boolean;
  /** The load guard tripped: the numbers mean nothing. */
  busy: boolean;
  results: ScenarioResult[];
  excluded: string[];
}

async function runSuite(
  suite: Suite,
  context: SuiteContext,
  options: RunBenchOptions,
): Promise<SuiteOutcome> {
  const { log } = options;
  const startedAt = new Date().toISOString();
  const machine = captureMachine();
  const scenarios = (await suite.scenarios(context))
    .filter(
      (scenario) => context.only.length === 0 || context.only.includes(scenario.framework.name),
    )
    .filter(
      (scenario) =>
        context.runtime === null || (scenario.runtime ?? currentRuntime()).name === context.runtime,
    );
  log(`${suite.name}: ${scenarios.length} scenario(s)`);
  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) results.push(await runScenario(scenario));
  // An internal row is printed and compared, never saved, so no published run can carry it.
  const internal = results.filter((scenario) =>
    INTERNAL_FRAMEWORKS.includes(scenario.framework.name),
  );
  if (internal.length > 0) {
    log(`  ${internal.length} internal scenario(s) (${INTERNAL_FRAMEWORKS.join(", ")}): not saved`);
  }
  const saved = results.filter((scenario) => !internal.includes(scenario));

  const conditions = suite.conditions?.() ?? {};
  const mode = conditions.mode ?? "standard";
  const overrides = conditions.overrides ?? {};
  const result: BenchResult = {
    schemaVersion: RESULT_SCHEMA_VERSION,
    suite: suite.name,
    startedAt,
    commit: captureCommit(options.cwd),
    mode,
    overrides,
    environment: conditions.environment ?? {},
    machine,
    scenarios: saved,
    ...(conditions.load === undefined ? {} : { load: conditions.load }),
  };
  // Read the baseline before saving, or this run would be its own baseline.
  const baseline = findBaseline(
    options.resultsDir,
    { suite: suite.name, machineKey: machine.key, mode },
    log,
  );
  const changes = baseline === null ? [] : compareRuns(baseline, result);
  for (const scenario of results) {
    const notes = environmentNotesFor(baseline, scenario, result.environment);
    formatScenario(scenario, changes, notes, log);
  }

  const excluded = conditions.excluded ?? [];
  if (excluded.length > 0) {
    log(`  EXCLUDED ${excluded.length} framework(s), not measured: ${excluded.join("; ")}`);
  }
  const invalid = conditions.invalid ?? [];
  if (invalid.length > 0) {
    for (const reason of invalid) log(`  ${reason}`);
    const threshold = conditions.load?.threshold;
    const limit = threshold === undefined ? "" : ` (load guard threshold ${threshold.toFixed(2)})`;
    log(`  not saved: the machine was busy${limit}. Rerun with nothing else running.`);
    return { saved: false, busy: true, results, excluded };
  }
  const path = saveResult(options.resultsDir, result);
  const overridden = Object.entries(overrides).map(([name, value]) => `${name}=${value}`);
  if (overridden.length > 0) {
    log(`  overrides ${overridden.join(", ")}: this run is not a baseline for any later run`);
  } else if (mode !== "standard") {
    log(`  mode ${mode}: not a baseline for standard runs, only for other ${mode} runs`);
  }
  if (baseline === null) {
    log(`  no previous run of ${suite.name} on this machine; this one is the baseline`);
  } else {
    const regressions = changes.filter((change) => change.status === "regression").length;
    log(`  compared with runs from ${baseline.from.join(", ")}: ${regressions} regression(s)`);
  }
  log(`  saved ${path}`);
  return { saved: true, busy: false, results, excluded };
}

/**
 * Returns the process exit code. Regressions are printed, not failed: there is no CI gate.
 * `--against` is the exception: a Fast loss beyond the spread exits 1, for a check run by hand.
 */
export async function runBench(options: RunBenchOptions): Promise<number> {
  const { log } = options;
  let args: BenchArgs;
  try {
    args = parseBenchArgs(options.argv);
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return 1;
  }

  const registered = options.suites.map((suite) => suite.name);
  const unknown = args.suites.filter((name) => !registered.includes(name));
  if (unknown.length > 0) {
    const known = registered.length === 0 ? "none" : registered.join(", ");
    log(`Unknown suite(s): ${unknown.join(", ")}. Registered: ${known}.`);
    return 1;
  }

  if (options.suites.length === 0) {
    log("No benchmark suites are registered yet, so there is nothing to run.");
    log("Suites live in bench/suites/<name>/ and are registered in bench/harness/src/suites.ts.");
    return 0;
  }

  const rival = args.against;
  const known = options.suites.find((suite) => suite.name === "server")?.frameworks;
  if (rival !== null && known !== undefined && !known.includes(rival)) {
    const rivals = known.filter((name) => name !== "fast");
    log(`unknown rival "${rival}"; known: ${rivals.join(", ")}`);
    return 1;
  }

  const chosen =
    args.suites.length === 0
      ? options.suites
      : options.suites.filter((suite) => args.suites.includes(suite.name));
  // A bare `bun run bench` is the quick self-check: Fast only. Naming a suite runs every framework in it.
  // The headline compares Fast with the rival's equal-security variant when the suite has one
  // (PRD-153); the rival as it comes is printed beside it, "out of the box".
  const secureRival =
    rival !== null && known?.includes(secureVariant(rival)) === true ? secureVariant(rival) : null;
  const only =
    args.against !== null
      ? [
          "fast",
          ...(secureRival === null ? [] : [secureRival]),
          args.against,
          ...(args.likeForLike ? [LIKE_FOR_LIKE] : []),
        ]
      : args.only.length === 0 && args.suites.length === 0
        ? ["fast"]
        : args.only;
  let allSaved = true;
  let lost = false;
  let anyExcluded = false;
  for (const suite of chosen) {
    const context: SuiteContext = {
      only,
      runtime: args.runtime,
      routes: args.routes,
      connections: args.connections,
      durationSeconds: args.durationSeconds,
      batteries: args.batteries,
      against: args.against,
      quick: args.quick,
      log,
    };
    const outcome = await runSuite(suite, context, options);
    allSaved &&= outcome.saved;
    anyExcluded ||= outcome.excluded.length > 0;
    if (args.against === null) continue;
    if (outcome.busy) {
      log(`comparison with ${args.against} is void: the machine was busy. Rerun when it is quiet.`);
      lost = true;
      continue;
    }
    const headline = secureRival ?? args.against;
    const rows = compareAgainst(outcome.results, headline);
    const title = secureRival === null ? undefined : "equal security";
    for (const line of formatAgainst(rows, headline, title)) log(line);
    lost ||= againstFailed(rows);
    if (secureRival !== null) {
      const plain = compareAgainst(outcome.results, args.against);
      for (const line of formatReference(plain, args.against, "out of the box")) log(line);
    }
    if (!args.likeForLike) continue;
    const alike = compareAgainst(outcome.results, args.against, "rps", LIKE_FOR_LIKE);
    for (const line of formatLikeForLike(alike, args.against)) log(line);
  }
  return allSaved && !lost && !anyExcluded ? 0 : 1;
}
