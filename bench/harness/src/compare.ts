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

export function compareRuns(previous: BenchResult, current: BenchResult): Change[] {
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

export function findPreviousRun(
  resultsDir: string,
  suite: string,
  machineKey: string,
): BenchResult | null {
  if (!existsSync(resultsDir)) return null;
  let latest: BenchResult | null = null;
  for (const file of readdirSync(resultsDir)) {
    if (!file.endsWith(".json")) continue;
    const result = readResult(join(resultsDir, file));
    if (result === null || result.suite !== suite || result.machine.key !== machineKey) continue;
    if (latest === null || Date.parse(result.startedAt) > Date.parse(latest.startedAt)) {
      latest = result;
    }
  }
  return latest;
}

export function saveResult(resultsDir: string, result: BenchResult): string {
  mkdirSync(resultsDir, { recursive: true });
  const stamp = result.startedAt.replace(/[:.]/g, "-");
  const path = join(resultsDir, `${result.suite}-${stamp}.json`);
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
  return path;
}
