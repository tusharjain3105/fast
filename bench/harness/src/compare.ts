import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { validateResult } from "./schema";
import type { BenchResult, RunMode, ScenarioResult } from "./schema";

export type ChangeStatus = "regression" | "improvement" | "unchanged" | "new";

export interface Change {
  scenario: string;
  framework: string;
  runtime: string;
  metric: string;
  unit: string;
  previous: number | null;
  current: number;
  /** current - previous median, in the metric's unit. */
  delta: number;
  /** A change must exceed this (the wider spread of the two runs, or the tolerance) to count. */
  threshold: number;
  status: ChangeStatus;
}

function scenarioKey(scenario: ScenarioResult): string {
  return [scenario.scenario, scenario.framework.name, scenario.runtime.name].join("\u0000");
}

type HasScenarios = Pick<BenchResult, "scenarios">;

export function compareRuns(previous: HasScenarios, current: HasScenarios): Change[] {
  const before = new Map(previous.scenarios.map((scenario) => [scenarioKey(scenario), scenario]));
  const changes: Change[] = [];
  for (const scenario of current.scenarios) {
    const old = before.get(scenarioKey(scenario));
    for (const [name, metric] of Object.entries(scenario.metrics)) {
      const base = {
        scenario: scenario.scenario,
        framework: scenario.framework.name,
        runtime: scenario.runtime.name,
        metric: name,
        unit: metric.unit,
        current: metric.median,
      };
      const oldMetric = old?.metrics[name];
      if (oldMetric === undefined) {
        changes.push({ ...base, previous: null, delta: 0, threshold: 0, status: "new" });
        continue;
      }
      const delta = metric.median - oldMetric.median;
      const threshold = Math.max(
        metric.spread,
        oldMetric.spread,
        metric.tolerance * Math.abs(oldMetric.median),
      );
      const worse = metric.better === "lower" ? delta > 0 : delta < 0;
      let status: ChangeStatus = "unchanged";
      if (Math.abs(delta) > threshold) status = worse ? "regression" : "improvement";
      changes.push({ ...base, previous: oldMetric.median, delta, threshold, status });
    }
  }
  return changes;
}

type ReadOutcome = { ok: true; result: BenchResult } | { ok: false; reason: string };

function readResult(path: string): ReadOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { ok: false, reason: `not JSON (${error instanceof Error ? error.message : error})` };
  }
  const validation = validateResult(parsed);
  if (!validation.ok) return { ok: false, reason: validation.errors.join("; ") };
  return { ok: true, result: validation.result };
}

export interface Baseline {
  scenarios: ScenarioResult[];
  /** startedAt of every saved run that contributed a scenario, oldest first. */
  from: string[];
}

// Per scenario, not per file: a run filtered with --only or --runtime holds only
// some scenarios, and taking the latest whole file would drop the rest from comparison.
export interface BaselineMatch {
  suite: string;
  machineKey: string;
  mode: RunMode;
}

// A run with overrides measured something other than the code under test, so it
// is compared against a baseline but never becomes one.
export function findBaseline(
  resultsDir: string,
  match: BaselineMatch,
  warn: (line: string) => void = (line) => console.warn(line),
): Baseline | null {
  if (!existsSync(resultsDir)) return null;
  const latest = new Map<string, { scenario: ScenarioResult; startedAt: string }>();
  for (const file of readdirSync(resultsDir)) {
    if (!file.endsWith(".json")) continue;
    const path = join(resultsDir, file);
    const outcome = readResult(path);
    if (!outcome.ok) {
      warn(`  warning: skipped ${path}, not a valid result: ${outcome.reason}`);
      continue;
    }
    const { result } = outcome;
    if (result.suite !== match.suite || result.machine.key !== match.machineKey) continue;
    if (result.mode !== match.mode || Object.keys(result.overrides).length > 0) continue;
    for (const scenario of result.scenarios) {
      const key = scenarioKey(scenario);
      const seen = latest.get(key);
      if (seen === undefined || Date.parse(result.startedAt) > Date.parse(seen.startedAt)) {
        latest.set(key, { scenario, startedAt: result.startedAt });
      }
    }
  }
  if (latest.size === 0) return null;
  const entries = [...latest.values()];
  const from = [...new Set(entries.map((entry) => entry.startedAt))].sort(
    (a, b) => Date.parse(a) - Date.parse(b),
  );
  return { scenarios: entries.map((entry) => entry.scenario), from };
}

// Validated on the way out: a file findBaseline would later skip must fail the run that wrote it.
export function saveResult(resultsDir: string, result: BenchResult): string {
  const validation = validateResult(result);
  if (!validation.ok) {
    throw new Error(
      `refusing to save an invalid ${result.suite} result: ${validation.errors.join("; ")}`,
    );
  }
  mkdirSync(resultsDir, { recursive: true });
  const stamp = result.startedAt.replace(/[:.]/g, "-");
  const path = join(resultsDir, `${result.suite}-${stamp}.json`);
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
  return path;
}
