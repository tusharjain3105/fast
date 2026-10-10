import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validateResult } from "../../../harness/src/schema";
import { createSelfSuite } from "../src/index";

const repoRoot = join(import.meta.dir, "..", "..", "..", "..");
const repoResults = join(repoRoot, "bench", "results");
const regressedCore = join(import.meta.dir, "fixtures", "regressed-core.ts");

// ---------------------------------------------------------------------------
// Task 2: the five self scenarios
// ---------------------------------------------------------------------------

describe("self suite — scenarios", () => {
  it("covers update, hydration, cold start, bundle and SSR, all for fast with warmups", async () => {
    const scenarios = await createSelfSuite({ quick: true }).scenarios({ only: [], runtime: null });
    const names = scenarios.map((scenario) => scenario.name);
    for (const prefix of ["update/", "hydrate/", "cold-start", "bundle/", "ssr/"]) {
      expect(names.some((name) => name.startsWith(prefix))).toBe(true);
    }
    expect(names.filter((name) => name.startsWith("update/")).length).toBeGreaterThan(1);
    expect(names.filter((name) => name.startsWith("hydrate/")).length).toBeGreaterThan(1);
    for (const scenario of scenarios) {
      expect(scenario.framework.name).toBe("fast");
      expect(scenario.warmup).toBeGreaterThan(0);
    }
  });

  it("every scenario reports a finite, positive sample for each declared metric", async () => {
    const scenarios = await createSelfSuite({ quick: true }).scenarios({ only: [], runtime: null });
    for (const scenario of scenarios) {
      const sample = await scenario.run();
      for (const name of Object.keys(scenario.metrics)) {
        const value = sample[name];
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThan(0);
      }
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 2: a deliberate regression is flagged by bun run bench self
// ---------------------------------------------------------------------------

describe("bun run bench self — deliberate regression", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-bench-self-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function bench(extraEnv: Record<string, string>): { code: number; out: string } {
    const proc = Bun.spawnSync(["bun", "run", "bench", "self"], {
      cwd: repoRoot,
      env: {
        ...process.env,
        FAST_BENCH_RESULTS_DIR: dir,
        FAST_BENCH_SELF_QUICK: "1",
        ...extraEnv,
      },
    });
    return { code: proc.exitCode ?? -1, out: proc.stdout.toString() + proc.stderr.toString() };
  }

  it("a regressed core is flagged on the update scenarios, against a clean baseline", () => {
    const before = existsSync(repoResults) ? readdirSync(repoResults) : [];

    const baseline = bench({});
    expect(baseline.code).toBe(0);
    expect(baseline.out).toMatch(/this one is the baseline/);

    const regressed = bench({ FAST_BENCH_SELF_CORE: regressedCore });
    expect(regressed.code).toBe(0);
    const lines = regressed.out.split("\n");
    const updateOne = lines.filter((line) => line.trim().startsWith("updateOne:"));
    expect(updateOne.length).toBeGreaterThan(0);
    for (const line of updateOne) expect(line).toContain("REGRESSION");
    expect(regressed.out).toMatch(/: [1-9]\d* regression\(s\)/);

    const files = readdirSync(dir);
    expect(files).toHaveLength(2);
    for (const file of files) {
      expect(validateResult(JSON.parse(readFileSync(join(dir, file), "utf8"))).ok).toBe(true);
    }
    expect(existsSync(repoResults) ? readdirSync(repoResults) : []).toEqual(before);
  }, 120_000);
});
