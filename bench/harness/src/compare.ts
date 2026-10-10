import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { validateResult } from "./schema";
import type { BenchResult, ScenarioResult } from "./schema";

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
  /** A change must exceed this (the wider spread of the two runs) to count. */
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
      const threshold = Math.max(metric.spread, oldMetric.spread);
      const worse = metric.better === "lower" ? delta > 0 : delta < 0;
      let status: ChangeStatus = "unchanged";
      if (Math.abs(delta) > threshold) status = worse ? "regression" : "improvement";
      changes.push({ ...base, previous: oldMetric.median, delta, threshold, status });
    }
  }
  return changes;
}

function readResult(path: string): BenchResult | null {
  try {
    const validation = validateResult(JSON.parse(readFileSync(path, "utf8")));
    return validation.ok ? validation.result : null;
  } catch {
    return null;
  }
}

export interface Baseline {
  scenarios: ScenarioResult[];
  /** startedAt of every saved run that contributed a scenario, oldest first. */
  from: string[];
}

// Per scenario, not per file: a run filtered with --only or --runtime holds only
// some scenarios, and taking the latest whole file would drop the rest from comparison.
export function findBaseline(
  resultsDir: string,
  suite: string,
  machineKey: string,
): Baseline | null {
  if (!existsSync(resultsDir)) return null;
  const latest = new Map<string, { scenario: ScenarioResult; startedAt: string }>();
  for (const file of readdirSync(resultsDir)) {
    if (!file.endsWith(".json")) continue;
    const result = readResult(join(resultsDir, file));
    if (result === null || result.suite !== suite || result.machine.key !== machineKey) continue;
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

export function saveResult(resultsDir: string, result: BenchResult): string {
  mkdirSync(resultsDir, { recursive: true });
  const stamp = result.startedAt.replace(/[:.]/g, "-");
  const path = join(resultsDir, `${result.suite}-${stamp}.json`);
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
  return path;
}
