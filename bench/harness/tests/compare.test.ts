import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compareRuns, findBaseline, saveResult } from "../src/compare";
import { RESULT_SCHEMA_VERSION } from "../src/schema";
import type { BenchResult, MetricResult } from "../src/schema";

function metric(overrides: Partial<MetricResult> = {}): MetricResult {
  return {
    unit: "ms",
    better: "lower",
    samples: 20,
    median: 10,
    p95: 12,
    spread: 1,
    min: 9,
    max: 13,
    tolerance: 0,
    ...overrides,
  };
}

function run(
  metrics: Record<string, MetricResult>,
  overrides: Partial<BenchResult> = {},
): BenchResult {
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    suite: "self",
    startedAt: "2026-10-10T10:00:00.000Z",
    commit: { sha: "aaaaaaa", dirty: false },
    mode: "standard",
    overrides: {},
    environment: {},
    machine: {
      key: "machine-a",
      cpuModel: "Apple M3 Pro",
      cores: 12,
      memoryBytes: 36 * 1024 ** 3,
      os: { platform: "darwin", release: "27.0.0", arch: "arm64" },
    },
    scenarios: [
      {
        scenario: "update",
        framework: { name: "fast", version: "1.0.1" },
        runtime: { name: "bun", version: "1.3.11" },
        warmup: 5,
        metrics,
      },
    ],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Task 1: regression detection
// ---------------------------------------------------------------------------

describe("compare — compareRuns", () => {
  it("a slower median beyond the spread — regression", () => {
    const [change] = compareRuns(run({ time: metric() }), run({ time: metric({ median: 12 }) }));
    expect(change?.status).toBe("regression");
    expect(change?.delta).toBe(2);
    expect(change?.threshold).toBe(1);
  });

  it("a slower median within the spread — unchanged, that is noise", () => {
    const [change] = compareRuns(run({ time: metric() }), run({ time: metric({ median: 10.8 }) }));
    expect(change?.status).toBe("unchanged");
  });

  it("a faster median beyond the spread — improvement, not a regression", () => {
    const [change] = compareRuns(run({ time: metric() }), run({ time: metric({ median: 7 }) }));
    expect(change?.status).toBe("improvement");
  });

  it("higher-is-better metrics invert the direction", () => {
    const previous = run({ rps: metric({ unit: "req/s", better: "higher", median: 1000 }) });
    const dropped = run({ rps: metric({ unit: "req/s", better: "higher", median: 900 }) });
    const rose = run({ rps: metric({ unit: "req/s", better: "higher", median: 1100 }) });
    expect(compareRuns(previous, dropped)[0]?.status).toBe("regression");
    expect(compareRuns(previous, rose)[0]?.status).toBe("improvement");
  });

  it("threshold is the wider of the two runs' spreads — a noisy run cannot flag a regression", () => {
    const [change] = compareRuns(
      run({ time: metric({ spread: 0.5 }) }),
      run({ time: metric({ median: 12, spread: 3 }) }),
    );
    expect(change?.threshold).toBe(3);
    expect(change?.status).toBe("unchanged");
  });

  it("a tolerance widens the threshold to that fraction of the previous median", () => {
    const previous = run({ time: metric({ median: 10, spread: 0.2, tolerance: 0.1 }) });
    const beyond = run({ time: metric({ median: 11.5, spread: 0.2, tolerance: 0.1 }) });
    const [change] = compareRuns(previous, beyond);
    expect(change?.threshold).toBeCloseTo(1);
    expect(change?.thresholdSource).toBe("tolerance");
    expect(change?.status).toBe("regression");
  });

  it("beyond the spread but within the tolerance — drift, not unchanged", () => {
    const previous = run({ time: metric({ median: 10, spread: 0.2, tolerance: 0.1 }) });
    const slower = run({ time: metric({ median: 10.9, spread: 0.2, tolerance: 0.1 }) });
    const faster = run({ time: metric({ median: 9.3, spread: 0.2, tolerance: 0.1 }) });
    expect(compareRuns(previous, slower)[0]?.status).toBe("drift");
    expect(compareRuns(previous, faster)[0]?.status).toBe("drift");
    expect(compareRuns(previous, slower)[0]?.spreadThreshold).toBeCloseTo(0.2);
  });

  it("within the spread — unchanged, even with a tolerance", () => {
    const previous = run({ time: metric({ median: 10, spread: 0.5, tolerance: 0.1 }) });
    const current = run({ time: metric({ median: 10.4, spread: 0.5, tolerance: 0.1 }) });
    expect(compareRuns(previous, current)[0]?.status).toBe("unchanged");
  });

  it("uses the larger of the two runs' tolerances", () => {
    const previous = run({ time: metric({ median: 10, spread: 0.2, tolerance: 0.2 }) });
    const current = run({ time: metric({ median: 11.5, spread: 0.2, tolerance: 0 }) });
    const [change] = compareRuns(previous, current);
    expect(change?.threshold).toBeCloseTo(2);
    expect(change?.status).toBe("drift");
  });

  it("a spread wider than the tolerance still sets the threshold", () => {
    const previous = run({ time: metric({ median: 10, spread: 3, tolerance: 0.1 }) });
    const current = run({ time: metric({ median: 12, spread: 0.5, tolerance: 0.1 }) });
    const [change] = compareRuns(previous, current);
    expect(change?.threshold).toBe(3);
    expect(change?.thresholdSource).toBe("spread");
  });

  it("zero spread on both sides (bundle bytes) — any worse value is a regression", () => {
    const previous = run({ bytes: metric({ unit: "B", median: 4096, spread: 0 }) });
    const current = run({ bytes: metric({ unit: "B", median: 4097, spread: 0 }) });
    expect(compareRuns(previous, current)[0]?.status).toBe("regression");
  });

  it("matches by scenario, framework, runtime and metric — a new one is reported as new", () => {
    const previous = run({ time: metric() });
    const current = run({ time: metric(), memory: metric({ unit: "B" }) });
    const changes = compareRuns(previous, current);
    expect(changes.map((change) => [change.metric, change.status])).toEqual([
      ["time", "unchanged"],
      ["memory", "new"],
    ]);
  });

  it("a different runtime is not compared against the other runtime's numbers", () => {
    const previous = run({ time: metric() });
    const current = run({ time: metric({ median: 50 }) });
    const scenario = current.scenarios[0];
    if (scenario === undefined) throw new Error("fixture has a scenario");
    scenario.runtime = { name: "node", version: "24.0.0" };
    expect(compareRuns(previous, current)[0]?.status).toBe("new");
  });
});

function withFramework(result: BenchResult, name: string): BenchResult {
  return {
    ...result,
    scenarios: result.scenarios.map((scenario) => ({
      ...scenario,
      framework: { ...scenario.framework, name },
    })),
  };
}

const selfOnA = { suite: "self", machineKey: "machine-a", mode: "standard" } as const;

function medianOf(
  baseline: ReturnType<typeof findBaseline>,
  framework: string,
): number | undefined {
  return baseline?.scenarios.find((scenario) => scenario.framework.name === framework)?.metrics.time
    ?.median;
}

describe("compare — findBaseline", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-bench-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("no saved runs — null", () => {
    expect(findBaseline(dir, selfOnA)).toBeNull();
  });

  it("missing directory — null", () => {
    expect(findBaseline(join(dir, "absent"), selfOnA)).toBeNull();
  });

  it("takes the latest saved run of each scenario on the same machine", () => {
    saveResult(
      dir,
      run({ time: metric({ median: 1 }) }, { startedAt: "2026-10-01T00:00:00.000Z" }),
    );
    saveResult(
      dir,
      run({ time: metric({ median: 2 }) }, { startedAt: "2026-10-03T00:00:00.000Z" }),
    );
    saveResult(
      dir,
      run({ time: metric({ median: 3 }) }, { startedAt: "2026-10-02T00:00:00.000Z" }),
    );
    const baseline = findBaseline(dir, selfOnA);
    expect(baseline?.scenarios).toHaveLength(1);
    expect(medianOf(baseline, "fast")).toBe(2);
    expect(baseline?.from).toEqual(["2026-10-03T00:00:00.000Z"]);
  });

  it("a later filtered run does not hide the scenarios it skipped", () => {
    saveResult(
      dir,
      run({ time: metric({ median: 1 }) }, { startedAt: "2026-10-01T00:00:00.000Z" }),
    );
    saveResult(
      dir,
      withFramework(
        run({ time: metric({ median: 7 }) }, { startedAt: "2026-10-02T00:00:00.000Z" }),
        "next",
      ),
    );
    const baseline = findBaseline(dir, selfOnA);
    expect(medianOf(baseline, "fast")).toBe(1);
    expect(medianOf(baseline, "next")).toBe(7);
    expect(baseline?.from).toEqual(["2026-10-01T00:00:00.000Z", "2026-10-02T00:00:00.000Z"]);
  });

  it("ignores other suites and other machines", () => {
    saveResult(
      dir,
      run({ time: metric({ median: 1 }) }, { startedAt: "2026-10-01T00:00:00.000Z" }),
    );
    saveResult(
      dir,
      run(
        { time: metric({ median: 2 }) },
        { suite: "server", startedAt: "2026-10-05T00:00:00.000Z" },
      ),
    );
    const other = run({ time: metric({ median: 3 }) }, { startedAt: "2026-10-06T00:00:00.000Z" });
    other.machine = { ...other.machine, key: "machine-b" };
    saveResult(dir, other);
    expect(medianOf(findBaseline(dir, selfOnA), "fast")).toBe(1);
  });

  it("skips files that are not valid results instead of crashing", () => {
    writeFileSync(join(dir, "broken.json"), "{ not json");
    writeFileSync(join(dir, "wrong-shape.json"), JSON.stringify({ suite: "self" }));
    saveResult(dir, run({ time: metric({ median: 4 }) }));
    expect(
      medianOf(
        findBaseline(dir, selfOnA, () => {}),
        "fast",
      ),
    ).toBe(4);
  });

  it("an invalid saved file — warns naming the file and why, once per file", () => {
    writeFileSync(join(dir, "broken.json"), "{ not json");
    writeFileSync(join(dir, "wrong-shape.json"), JSON.stringify({ suite: "self" }));
    saveResult(dir, run({ time: metric({ median: 4 }) }));
    const warnings: string[] = [];
    findBaseline(dir, selfOnA, (line) => warnings.push(line));
    expect(warnings).toHaveLength(2);
    expect(warnings.find((line) => line.includes(join(dir, "broken.json")))).toMatch(/not JSON/);
    expect(warnings.find((line) => line.includes(join(dir, "wrong-shape.json")))).toMatch(
      /schemaVersion/,
    );
  });

  it("a valid file from another suite or machine — no warning", () => {
    saveResult(dir, run({ time: metric() }, { suite: "server" }));
    const warnings: string[] = [];
    findBaseline(dir, selfOnA, (line) => warnings.push(line));
    expect(warnings).toEqual([]);
  });

  it("a run with overrides (a fixture core) — never a baseline", () => {
    saveResult(
      dir,
      run({ time: metric({ median: 1 }) }, { startedAt: "2026-10-01T00:00:00.000Z" }),
    );
    saveResult(
      dir,
      run(
        { time: metric({ median: 50 }) },
        { startedAt: "2026-10-02T00:00:00.000Z", overrides: { core: "fixture.ts" } },
      ),
    );
    expect(medianOf(findBaseline(dir, selfOnA), "fast")).toBe(1);
  });

  it("a quick run is compared only with quick runs, and never a standard one's baseline", () => {
    saveResult(
      dir,
      run({ time: metric({ median: 1 }) }, { startedAt: "2026-10-01T00:00:00.000Z" }),
    );
    saveResult(
      dir,
      run(
        { time: metric({ median: 2 }) },
        { startedAt: "2026-10-02T00:00:00.000Z", mode: "quick" },
      ),
    );
    expect(medianOf(findBaseline(dir, selfOnA), "fast")).toBe(1);
    expect(medianOf(findBaseline(dir, { ...selfOnA, mode: "quick" }), "fast")).toBe(2);
  });

  it("saveResult with an invalid result — throws naming the field, writes nothing", () => {
    const bad = run({ time: metric({ median: Number.NaN }) });
    expect(() => saveResult(dir, bad)).toThrow(/scenarios\[0\]\.metrics\.time\.median/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("saveResult writes one JSON file named by suite and time", () => {
    const path = saveResult(dir, run({ time: metric() }));
    expect(path.startsWith(dir)).toBe(true);
    expect(path).toMatch(/self-2026-10-10T10-00-00-000Z\.json$/);
  });
});
