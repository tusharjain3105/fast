import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { ImportedScenario, MetricSpec } from "../../../harness/src/runner";
import type { Versioned } from "../../../harness/src/schema";
import { TIMING_TOLERANCE } from "../../self/src/timing";
import { JFB_FRAMEWORKS } from "./jfb";

interface JfbResult {
  framework: string;
  keyed: boolean;
  benchmark: string;
  values: Record<string, { values?: number[] }>;
}

interface BenchmarkShape {
  /** jfb's own warmup runs before its measured ones (benchmarksCommon.ts at the pinned commit). */
  warmup: number;
  /** jfb value key to harness metric name and spec. */
  metrics: Record<string, { name: string; spec: MetricSpec }>;
}

const CPU: BenchmarkShape["metrics"] = {
  total: { name: "total", spec: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE } },
  script: { name: "script", spec: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE } },
  paint: { name: "paint", spec: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE } },
};
const MEMORY: BenchmarkShape["metrics"] = {
  DEFAULT: { name: "memory", spec: { unit: "MB", better: "lower", tolerance: TIMING_TOLERANCE } },
};
// jfb rounds sizes to 0.1 kB, so an unchanged bundle reports the same number every run.
const SIZE: BenchmarkShape["metrics"] = {
  DEFAULT: { name: "size", spec: { unit: "kB", better: "lower", tolerance: 0 } },
};

export const JFB_BENCHMARKS: Record<string, BenchmarkShape> = {
  "01_run1k": { warmup: 5, metrics: CPU },
  "02_replace1k": { warmup: 5, metrics: CPU },
  "03_update10th1k_x16": { warmup: 3, metrics: CPU },
  "04_select1k": { warmup: 5, metrics: CPU },
  "05_swap1k": { warmup: 5, metrics: CPU },
  "06_remove-one-1k": { warmup: 5, metrics: CPU },
  "07_create10k": { warmup: 5, metrics: CPU },
  "08_create1k-after1k_x2": { warmup: 5, metrics: CPU },
  "09_clear1k_x8": { warmup: 5, metrics: CPU },
  "21_ready-memory": { warmup: 0, metrics: MEMORY },
  "22_run-memory": { warmup: 0, metrics: MEMORY },
  "25_run-clear-memory": { warmup: 0, metrics: MEMORY },
  "41_size-uncompressed": { warmup: 0, metrics: SIZE },
  "42_size-compressed": { warmup: 0, metrics: SIZE },
  "43_first-paint": {
    warmup: 0,
    metrics: {
      DEFAULT: {
        name: "firstPaint",
        spec: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
      },
    },
  },
};

export interface ImportOptions {
  /** Harness framework names, keys of JFB_FRAMEWORKS. */
  frameworks: string[];
  browser: Versioned;
}

export interface ImportedRun {
  scenarios: ImportedScenario[];
  /** Frameworks asked for that produced no result file: their build or run failed. */
  missing: string[];
}

// "react-hooks-v19.2.0-keyed" is jfb's directory, its version, and keyed or not.
function parseFramework(label: string): { directory: string; version: string } | null {
  const match = /^(.+)-v(.+)-keyed$/.exec(label);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { directory: match[1], version: match[2] };
}

function readResult(path: string, file: string): JfbResult {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as JfbResult;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`client: could not read jfb result ${file} (${reason})`);
  }
}

/** Reads webdriver-ts/results/*.json into one imported scenario per framework and benchmark. */
export function importResults(dir: string, options: ImportOptions): ImportedRun {
  const byDirectory = new Map(
    options.frameworks.map((name) => [JFB_FRAMEWORKS[name] ?? name, name] as const),
  );
  const scenarios: ImportedScenario[] = [];
  const seen = new Set<string>();
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()) {
    const result = readResult(join(dir, file), file);
    if (result.keyed !== true) continue;
    const parsed = parseFramework(result.framework);
    const name = parsed === null ? undefined : byDirectory.get(parsed.directory);
    if (parsed === null || name === undefined) continue;
    const shape = JFB_BENCHMARKS[result.benchmark];
    if (shape === undefined) {
      throw new Error(
        `client: ${file} is benchmark "${result.benchmark}", which the importer does not know`,
      );
    }
    const metrics: Record<string, MetricSpec> = {};
    const samples: Record<string, number[]> = {};
    for (const [key, metric] of Object.entries(shape.metrics)) {
      const values = result.values[key]?.values;
      if (values === undefined) throw new Error(`client: ${file} has no "${key}" values`);
      metrics[metric.name] = metric.spec;
      samples[metric.name] = values;
    }
    seen.add(name);
    scenarios.push({
      name: `jfb/${result.benchmark}`,
      framework: { name, version: parsed.version },
      runtime: options.browser,
      warmup: shape.warmup,
      metrics,
      samples,
    });
  }
  return { scenarios, missing: options.frameworks.filter((name) => !seen.has(name)) };
}
