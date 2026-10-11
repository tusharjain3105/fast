import { describe, expect, it } from "bun:test";

import { RESULT_SCHEMA_VERSION, validateResult } from "../src/schema";
import type { BenchResult } from "../src/schema";

function validResult(): BenchResult {
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    suite: "self",
    startedAt: "2026-10-10T10:00:00.000Z",
    commit: { sha: "43132b9", dirty: false },
    mode: "standard",
    overrides: {},
    environment: { "happy-dom": "20.14.6" },
    machine: {
      key: "abc123",
      cpuModel: "Apple M3 Pro",
      cores: 12,
      memoryBytes: 36 * 1024 ** 3,
      os: { platform: "darwin", release: "27.0.0", arch: "arm64" },
    },
    scenarios: [
      {
        scenario: "update-1000-bindings",
        framework: { name: "fast", version: "1.0.1" },
        runtime: { name: "bun", version: "1.3.11" },
        warmup: 5,
        metrics: {
          time: {
            unit: "ms",
            better: "lower",
            samples: 20,
            median: 1.2,
            p95: 1.9,
            spread: 0.3,
            min: 1.0,
            max: 2.1,
            tolerance: 0.1,
          },
        },
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Task 1: result schema validation
// ---------------------------------------------------------------------------

describe("schema — validateResult", () => {
  it("accepts a complete result", () => {
    const outcome = validateResult(validResult());
    expect(outcome.errors).toEqual([]);
    expect(outcome.ok).toBe(true);
  });

  it("round-trips through JSON", () => {
    const outcome = validateResult(JSON.parse(JSON.stringify(validResult())));
    expect(outcome.ok).toBe(true);
  });

  it("an optional load record — accepted when well formed, each bad field named", () => {
    const good = {
      ...validResult(),
      load: { threshold: 5, records: [{ label: "fast", before: 2, after: 3 }] },
    };
    expect(validateResult(good).ok).toBe(true);
    const bad = { ...validResult(), load: { threshold: "5", records: [{ label: "", before: 2 }] } };
    const message = validateResult(bad).errors.join("\n");
    expect(message).toContain("load.threshold");
    expect(message).toContain("load.records[0].label");
    expect(message).toContain("load.records[0].after");
  });

  it("not an object — rejected", () => {
    expect(validateResult(null).ok).toBe(false);
    expect(validateResult("result").ok).toBe(false);
    expect(validateResult([]).ok).toBe(false);
  });

  it("wrong schema version — rejected with the version in the message", () => {
    const outcome = validateResult({ ...validResult(), schemaVersion: 99 });
    expect(outcome.ok).toBe(false);
    expect(outcome.errors.join("\n")).toContain("schemaVersion");
  });

  it("missing machine fields — each one named", () => {
    const result = validResult() as unknown as Record<string, unknown>;
    result.machine = { key: "abc123", cores: 12 };
    const outcome = validateResult(result);
    expect(outcome.ok).toBe(false);
    const message = outcome.errors.join("\n");
    expect(message).toContain("machine.cpuModel");
    expect(message).toContain("machine.memoryBytes");
    expect(message).toContain("machine.os");
  });

  it("missing framework or runtime version — rejected, results must record versions", () => {
    const result = validResult();
    const scenario = result.scenarios[0] as unknown as Record<string, unknown>;
    scenario.framework = { name: "fast" };
    scenario.runtime = { version: "1.3.11" };
    const outcome = validateResult(result);
    expect(outcome.ok).toBe(false);
    const message = outcome.errors.join("\n");
    expect(message).toContain("scenarios[0].framework.version");
    expect(message).toContain("scenarios[0].runtime.name");
  });

  it("metric without a statistic — names the metric path", () => {
    const result = validResult();
    const metric = result.scenarios[0]?.metrics.time as unknown as Record<string, unknown>;
    delete metric.p95;
    const outcome = validateResult(result);
    expect(outcome.ok).toBe(false);
    expect(outcome.errors.join("\n")).toContain("scenarios[0].metrics.time.p95");
  });

  it("metric direction other than lower or higher — rejected", () => {
    const result = validResult();
    const metric = result.scenarios[0]?.metrics.time as unknown as Record<string, unknown>;
    metric.better = "faster";
    expect(validateResult(result).ok).toBe(false);
  });

  it("non-integer or zero sample count — rejected", () => {
    const result = validResult();
    const metric = result.scenarios[0]?.metrics.time as unknown as Record<string, unknown>;
    metric.samples = 0;
    expect(validateResult(result).ok).toBe(false);
    metric.samples = 1.5;
    expect(validateResult(result).ok).toBe(false);
  });

  it("startedAt that is not a date — rejected", () => {
    expect(validateResult({ ...validResult(), startedAt: "yesterday" }).ok).toBe(false);
  });

  it("commit sha may be null outside a git checkout", () => {
    const outcome = validateResult({ ...validResult(), commit: { sha: null, dirty: false } });
    expect(outcome.ok).toBe(true);
  });

  it("mode other than standard or quick — rejected", () => {
    const outcome = validateResult({ ...validResult(), mode: "fast" });
    expect(outcome.ok).toBe(false);
    expect(outcome.errors.join("\n")).toContain("mode");
  });

  it("overrides and environment must map names to non-empty strings", () => {
    const outcome = validateResult({
      ...validResult(),
      overrides: { core: 1 },
      environment: { "happy-dom": "" },
    });
    expect(outcome.ok).toBe(false);
    const message = outcome.errors.join("\n");
    expect(message).toContain("overrides.core");
    expect(message).toContain("environment.happy-dom");
  });

  it("a result without mode, overrides or environment — each one named", () => {
    const result = validResult() as unknown as Record<string, unknown>;
    delete result.mode;
    delete result.overrides;
    delete result.environment;
    const message = validateResult(result).errors.join("\n");
    expect(message).toContain("mode");
    expect(message).toContain("overrides");
    expect(message).toContain("environment");
  });

  it("a negative or missing metric tolerance — rejected", () => {
    const result = validResult();
    const metric = result.scenarios[0]?.metrics.time as unknown as Record<string, unknown>;
    metric.tolerance = -0.1;
    expect(validateResult(result).errors.join("\n")).toContain(
      "scenarios[0].metrics.time.tolerance",
    );
    delete metric.tolerance;
    expect(validateResult(result).errors.join("\n")).toContain(
      "scenarios[0].metrics.time.tolerance",
    );
  });
});
