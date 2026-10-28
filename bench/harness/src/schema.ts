import type { Summary } from "./stats";

export const RESULT_SCHEMA_VERSION = 2;

export type Direction = "lower" | "higher";

/** A quick run takes fewer sizes; it exists for a suite's own tests. */
export type RunMode = "standard" | "quick";

export interface MetricResult extends Summary {
  unit: string;
  better: Direction;
  /** Fraction of the previous median a change must also exceed; 0 for exact metrics. */
  tolerance: number;
}

export interface Versioned {
  name: string;
  version: string;
}

export interface Machine {
  /** Stable hash of the hardware fields; runs compare only within one key. */
  key: string;
  cpuModel: string;
  cores: number;
  memoryBytes: number;
  os: { platform: string; release: string; arch: string };
}

export interface ScenarioResult {
  scenario: string;
  framework: Versioned;
  runtime: Versioned;
  warmup: number;
  metrics: Record<string, MetricResult>;
}

export interface LoadRecord {
  label: string;
  /** 1-minute load average before and after one framework's run. */
  before: number;
  after: number;
}

export interface LoadGuardResult {
  threshold: number;
  records: LoadRecord[];
}

export interface BenchResult {
  schemaVersion: typeof RESULT_SCHEMA_VERSION;
  suite: string;
  startedAt: string;
  commit: { sha: string | null; dirty: boolean };
  /** Runs compare only with runs of the same mode. */
  mode: RunMode;
  /** What stood in for the code under test, e.g. a regressed fixture core. Never a baseline. */
  overrides: Record<string, string>;
  /** Versions besides framework and runtime that move the numbers, e.g. a simulated DOM. */
  environment: Record<string, string>;
  machine: Machine;
  scenarios: ScenarioResult[];
  /** Suites that guard against a busy machine record what they read. */
  load?: LoadGuardResult;
}

export type Validation =
  | { ok: true; result: BenchResult; errors: [] }
  | { ok: false; errors: string[] };

type Checker = (path: string, value: unknown) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createChecker(errors: string[]): {
  record: (path: string, value: unknown) => Record<string, unknown> | null;
  string: Checker;
  number: Checker;
  count: Checker;
} {
  function record(path: string, value: unknown): Record<string, unknown> | null {
    if (isRecord(value)) return value;
    errors.push(`${path}: expected an object`);
    return null;
  }
  function string(path: string, value: unknown): void {
    if (typeof value !== "string" || value.length === 0) {
      errors.push(`${path}: expected a non-empty string`);
    }
  }
  function number(path: string, value: unknown): void {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      errors.push(`${path}: expected a finite number`);
    }
  }
  function count(path: string, value: unknown): void {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      errors.push(`${path}: expected a non-negative integer`);
    }
  }
  return { record, string, number, count };
}

function validateStringMap(
  check: ReturnType<typeof createChecker>,
  path: string,
  value: unknown,
): void {
  const map = check.record(path, value);
  if (map === null) return;
  for (const [key, entry] of Object.entries(map)) check.string(`${path}.${key}`, entry);
}

function validateMachine(check: ReturnType<typeof createChecker>, value: unknown): void {
  const machine = check.record("machine", value);
  if (machine === null) return;
  check.string("machine.key", machine.key);
  check.string("machine.cpuModel", machine.cpuModel);
  check.count("machine.cores", machine.cores);
  check.count("machine.memoryBytes", machine.memoryBytes);
  const os = check.record("machine.os", machine.os);
  if (os === null) return;
  check.string("machine.os.platform", os.platform);
  check.string("machine.os.release", os.release);
  check.string("machine.os.arch", os.arch);
}

function validateVersioned(
  check: ReturnType<typeof createChecker>,
  path: string,
  value: unknown,
): void {
  const versioned = check.record(path, value);
  if (versioned === null) return;
  check.string(`${path}.name`, versioned.name);
  check.string(`${path}.version`, versioned.version);
}

function validateMetric(
  check: ReturnType<typeof createChecker>,
  errors: string[],
  path: string,
  value: unknown,
): void {
  const metric = check.record(path, value);
  if (metric === null) return;
  check.string(`${path}.unit`, metric.unit);
  if (metric.better !== "lower" && metric.better !== "higher") {
    errors.push(`${path}.better: expected "lower" or "higher"`);
  }
  check.count(`${path}.samples`, metric.samples);
  if (metric.samples === 0) errors.push(`${path}.samples: expected at least one sample`);
  for (const stat of ["median", "p95", "spread", "min", "max"] as const) {
    check.number(`${path}.${stat}`, metric[stat]);
  }
  const tolerance = metric.tolerance;
  if (typeof tolerance !== "number" || !Number.isFinite(tolerance) || tolerance < 0) {
    errors.push(`${path}.tolerance: expected a non-negative number`);
  }
}

function validateLoad(
  check: ReturnType<typeof createChecker>,
  errors: string[],
  value: unknown,
): void {
  const load = check.record("load", value);
  if (load === null) return;
  check.number("load.threshold", load.threshold);
  if (!Array.isArray(load.records)) {
    errors.push("load.records: expected an array");
    return;
  }
  load.records.forEach((entry: unknown, index) => {
    const record = check.record(`load.records[${index}]`, entry);
    if (record === null) return;
    check.string(`load.records[${index}].label`, record.label);
    check.number(`load.records[${index}].before`, record.before);
    check.number(`load.records[${index}].after`, record.after);
  });
}

function validateScenario(
  check: ReturnType<typeof createChecker>,
  errors: string[],
  path: string,
  value: unknown,
): void {
  const scenario = check.record(path, value);
  if (scenario === null) return;
  check.string(`${path}.scenario`, scenario.scenario);
  validateVersioned(check, `${path}.framework`, scenario.framework);
  validateVersioned(check, `${path}.runtime`, scenario.runtime);
  check.count(`${path}.warmup`, scenario.warmup);
  const metrics = check.record(`${path}.metrics`, scenario.metrics);
  if (metrics === null) return;
  for (const [name, metric] of Object.entries(metrics)) {
    validateMetric(check, errors, `${path}.metrics.${name}`, metric);
  }
}

/** Hand-rolled so the harness has no dependencies; every error names its JSON path. */
export function validateResult(value: unknown): Validation {
  const errors: string[] = [];
  const check = createChecker(errors);
  const result = check.record("result", value);
  if (result === null) return { ok: false, errors };

  if (result.schemaVersion !== RESULT_SCHEMA_VERSION) {
    errors.push(
      `schemaVersion: expected ${RESULT_SCHEMA_VERSION}, got ${JSON.stringify(result.schemaVersion)}`,
    );
  }
  check.string("suite", result.suite);
  if (typeof result.startedAt !== "string" || Number.isNaN(Date.parse(result.startedAt))) {
    errors.push("startedAt: expected an ISO date string");
  }
  const commit = check.record("commit", result.commit);
  if (commit !== null) {
    if (commit.sha !== null) check.string("commit.sha", commit.sha);
    if (typeof commit.dirty !== "boolean") errors.push("commit.dirty: expected a boolean");
  }
  if (result.mode !== "standard" && result.mode !== "quick") {
    errors.push(`mode: expected "standard" or "quick", got ${JSON.stringify(result.mode)}`);
  }
  validateStringMap(check, "overrides", result.overrides);
  validateStringMap(check, "environment", result.environment);
  validateMachine(check, result.machine);
  if (result.load !== undefined) validateLoad(check, errors, result.load);
  if (Array.isArray(result.scenarios)) {
    result.scenarios.forEach((scenario: unknown, index) => {
      validateScenario(check, errors, `scenarios[${index}]`, scenario);
    });
  } else {
    errors.push("scenarios: expected an array");
  }

  if (errors.length > 0) return { ok: false, errors };
  // Every field above was checked, so the cast only restates what was proven.
  return { ok: true, result: result as unknown as BenchResult, errors: [] };
}
