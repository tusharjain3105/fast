import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseBenchArgs, runBench, runScenario } from "../src/runner";
import type { Suite } from "../src/runner";
import { validateResult } from "../src/schema";

// ---------------------------------------------------------------------------
// Task 1: runner, warmup, CLI arguments and the bun run bench entry point
// ---------------------------------------------------------------------------

describe("runner — runScenario", () => {
  it("does the warmup runs before the measured runs and keeps only the measured samples", async () => {
    const calls: number[] = [];
    let call = 0;
    const result = await runScenario({
      name: "counting",
      framework: { name: "fast", version: "1.0.1" },
      warmup: 3,
      iterations: 5,
      metrics: { time: { unit: "ms", better: "lower" } },
      run: () => {
        call += 1;
        calls.push(call);
        return { time: call };
      },
    });
    expect(calls).toHaveLength(8);
    expect(result.warmup).toBe(3);
    expect(result.metrics.time?.samples).toBe(5);
    expect(result.metrics.time?.min).toBe(4);
    expect(result.metrics.time?.median).toBe(6);
  });

  it("a run that omits a declared metric — throws naming it", async () => {
    await expect(
      runScenario({
        name: "partial",
        framework: { name: "fast", version: "1.0.1" },
        warmup: 0,
        iterations: 1,
        metrics: { time: { unit: "ms", better: "lower" } },
        run: () => ({}),
      }),
    ).rejects.toThrow(/time/);
  });

  it("records the runtime the scenario ran on, defaulting to this process", async () => {
    const result = await runScenario({
      name: "runtime",
      framework: { name: "fast", version: "1.0.1" },
      warmup: 0,
      iterations: 1,
      metrics: { time: { unit: "ms", better: "lower" } },
      run: () => ({ time: 1 }),
    });
    expect(result.runtime).toEqual({ name: "bun", version: Bun.version });
  });
});

describe("runner — parseBenchArgs", () => {
  it("no arguments — every suite, no filters", () => {
    expect(parseBenchArgs([])).toEqual({ suites: [], only: [], runtime: null });
  });

  it("suite names, --only and --runtime", () => {
    expect(parseBenchArgs(["app", "--only", "next,fast", "--runtime", "bun"])).toEqual({
      suites: ["app"],
      only: ["next", "fast"],
      runtime: "bun",
    });
  });

  it("an unknown runtime — throws", () => {
    expect(() => parseBenchArgs(["--runtime", "deno"])).toThrow(/node or bun/);
  });
});

describe("runner — runBench", () => {
  let dir = "";
  let lines: string[] = [];
  const log = (line: string): void => {
    lines.push(line);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-bench-"));
    lines = [];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function fixtureSuite(sampleFor: () => number): Suite {
    return {
      name: "fixture",
      scenarios: () => [
        {
          name: "work",
          framework: { name: "fast", version: "1.0.1" },
          warmup: 1,
          iterations: 5,
          metrics: { time: { unit: "ms", better: "lower" } },
          run: () => ({ time: sampleFor() }),
        },
      ],
    };
  }

  it("no suites registered — clear message, exit 0, nothing written", async () => {
    const code = await runBench({ argv: [], suites: [], resultsDir: dir, log });
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/No benchmark suites are registered yet/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("an unknown suite name — lists the registered ones and exits 1", async () => {
    const code = await runBench({
      argv: ["nope"],
      suites: [fixtureSuite(() => 1)],
      resultsDir: dir,
      log,
    });
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain("fixture");
  });

  it("writes one valid result per suite run, then flags a regression on the next run", async () => {
    expect(
      await runBench({ argv: [], suites: [fixtureSuite(() => 10)], resultsDir: dir, log }),
    ).toBe(0);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const saved: unknown = JSON.parse(readFileSync(join(dir, files[0] ?? ""), "utf8"));
    expect(validateResult(saved).ok).toBe(true);
    expect(lines.join("\n")).toMatch(/no previous run/i);

    lines = [];
    expect(
      await runBench({ argv: ["fixture"], suites: [fixtureSuite(() => 20)], resultsDir: dir, log }),
    ).toBe(0);
    expect(readdirSync(dir)).toHaveLength(2);
    expect(lines.join("\n")).toMatch(/REGRESSION/);
  });

  it("--only filters scenarios by framework", async () => {
    const suite: Suite = {
      name: "pair",
      scenarios: () =>
        ["fast", "next"].map((name) => ({
          name: "work",
          framework: { name, version: "1.0.0" },
          warmup: 0,
          iterations: 1,
          metrics: { time: { unit: "ms", better: "lower" as const } },
          run: () => ({ time: 1 }),
        })),
    };
    await runBench({ argv: ["--only", "next"], suites: [suite], resultsDir: dir, log });
    const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0] ?? ""), "utf8")) as {
      scenarios: { framework: { name: string } }[];
    };
    expect(saved.scenarios.map((scenario) => scenario.framework.name)).toEqual(["next"]);
  });

  it("a bare run is Fast only; naming the suite runs every framework", async () => {
    const suite: Suite = {
      name: "pair",
      scenarios: () =>
        ["fast", "next"].map((name) => ({
          name: "work",
          framework: { name, version: "1.0.0" },
          warmup: 0,
          iterations: 1,
          metrics: { time: { unit: "ms", better: "lower" as const } },
          run: () => ({ time: 1 }),
        })),
    };
    const frameworksOfLatest = (): string[] => {
      const latest = readdirSync(dir).sort().at(-1) ?? "";
      const saved = JSON.parse(readFileSync(join(dir, latest), "utf8")) as {
        scenarios: { framework: { name: string } }[];
      };
      return saved.scenarios.map((scenario) => scenario.framework.name);
    };
    await runBench({ argv: [], suites: [suite], resultsDir: dir, log });
    expect(frameworksOfLatest()).toEqual(["fast"]);
    await Bun.sleep(2);
    await runBench({ argv: ["pair"], suites: [suite], resultsDir: dir, log });
    expect(frameworksOfLatest()).toEqual(["fast", "next"]);
  });

  it("--runtime keeps only scenarios on that runtime", async () => {
    const suite: Suite = {
      name: "runtimes",
      scenarios: () =>
        ["node", "bun"].map((runtime) => ({
          name: "work",
          framework: { name: "express", version: "5.0.0" },
          runtime: { name: runtime, version: "1" },
          warmup: 0,
          iterations: 1,
          metrics: { time: { unit: "ms", better: "lower" as const } },
          run: () => ({ time: 1 }),
        })),
    };
    await runBench({
      argv: ["runtimes", "--runtime", "node"],
      suites: [suite],
      resultsDir: dir,
      log,
    });
    const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0] ?? ""), "utf8")) as {
      scenarios: { runtime: { name: string } }[];
    };
    expect(saved.scenarios.map((scenario) => scenario.runtime.name)).toEqual(["node"]);
  });
});

describe("bun run bench — entry point", () => {
  it("with no suites registered — prints the message and exits 0", () => {
    const repoRoot = join(import.meta.dir, "..", "..", "..");
    const proc = Bun.spawnSync(["bun", "run", "bench"], { cwd: repoRoot });
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString()).toMatch(/No benchmark suites are registered yet/);
  });
});
