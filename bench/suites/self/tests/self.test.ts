import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { MeasuredScenario, Scenario, SuiteContext } from "../../../harness/src/runner";
import { validateResult } from "../../../harness/src/schema";
import { BUNDLE_FIXTURE, clientOutputSizes } from "../src/bundle";
import { createSelfSuite } from "../src/index";

const benchRoot = join(import.meta.dir, "..", "..", "..");
const repoRoot = join(benchRoot, "..");
const repoResults = join(benchRoot, "results");
const regressedCore = join(import.meta.dir, "fixtures", "regressed-core.ts");
const context: SuiteContext = { only: [], runtime: null, log: () => {} };

function measured(scenario: Scenario): MeasuredScenario {
  if (!("run" in scenario)) throw new Error(`${scenario.name} is not a measured scenario`);
  return scenario;
}

function installedVersion(name: string): string {
  const manifest = JSON.parse(
    readFileSync(join(benchRoot, "node_modules", name, "package.json"), "utf8"),
  ) as { version: string };
  return manifest.version;
}

// ---------------------------------------------------------------------------
// Task 2: the five self scenarios
// ---------------------------------------------------------------------------

describe("self suite — scenarios", () => {
  it("covers update, hydration, cold start, bundle and SSR, all for fast with warmups", async () => {
    const scenarios = await createSelfSuite({ quick: true }).scenarios(context);
    const names = scenarios.map((scenario) => scenario.name);
    for (const prefix of ["update/", "hydrate/", "cold-start", "bundle/", "ssr/"]) {
      expect(names.some((name) => name.startsWith(prefix))).toBe(true);
    }
    expect(names.filter((name) => name.startsWith("update/")).length).toBeGreaterThan(1);
    for (const scenario of scenarios) {
      expect(scenario.framework.name).toBe("fast");
      expect(scenario.warmup).toBeGreaterThan(0);
    }
  });

  it("every scenario reports a finite, positive sample for each declared metric", async () => {
    const scenarios = await createSelfSuite({ quick: true }).scenarios(context);
    for (const scenario of scenarios) {
      const sample = await measured(scenario).run();
      for (const name of Object.keys(scenario.metrics)) {
        const value = sample[name];
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThan(0);
      }
    }
  }, 60_000);

  it("records quick mode, the core override and the happy-dom version", async () => {
    const plain = createSelfSuite({});
    await plain.scenarios(context);
    expect(plain.conditions?.()).toEqual({
      mode: "standard",
      overrides: {},
      environment: { "happy-dom": installedVersion("happy-dom") },
    });

    const fixture = createSelfSuite({ quick: true, corePath: regressedCore });
    await fixture.scenarios(context);
    expect(fixture.conditions?.()).toMatchObject({
      mode: "quick",
      overrides: { core: regressedCore },
    });
  });

  it("a core override that does not exist — the error names its path", async () => {
    const missing = join(import.meta.dir, "fixtures", "no-such-core.ts");
    await expect(createSelfSuite({ corePath: missing }).scenarios(context)).rejects.toThrow(
      missing,
    );
  });
});

// ---------------------------------------------------------------------------
// Task 2: the bundle scenario measures the real fast build output
// ---------------------------------------------------------------------------

describe("self suite — bundle through fast build", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(benchRoot, "suites", "self", "fixtures", ".work-test-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reports the client output of a real `fast build` of the JSX counter app", async () => {
    cpSync(BUNDLE_FIXTURE, dir, { recursive: true });
    const build = Bun.spawnSync(
      [process.execPath, join(repoRoot, "packages", "cli", "src", "index.ts"), "build", dir],
      { cwd: repoRoot },
    );
    expect(build.exitCode).toBe(0);
    const clientDir = join(dir, ".fast", "dist", "client");
    const files = [...new Bun.Glob("**/*.js").scanSync({ cwd: clientDir, dot: true })];
    // Route entry, the generated client entry, and at least one shared chunk.
    expect(files.length).toBeGreaterThanOrEqual(3);
    const rawTotal = files.reduce(
      (total, file) => total + readFileSync(join(clientDir, file)).length,
      0,
    );

    const scenarios = await createSelfSuite({ quick: true }).scenarios(context);
    const bundle = scenarios.find((scenario) => scenario.name === "bundle/counter-app");
    if (bundle === undefined) throw new Error("no bundle/counter-app scenario");
    const sample = await measured(bundle).run();
    expect(sample.minifiedBytes).toBe(rawTotal);
    expect(clientOutputSizes(clientDir).minifiedBytes).toBe(rawTotal);
    expect(sample.gzipBytes).toBeLessThan(rawTotal);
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

  /** Names of the scenarios whose printed block has a line containing the marker. */
  function scenariosWith(out: string, marker: string): string[] {
    const names = new Set<string>();
    let scenario = "";
    for (const line of out.split("\n")) {
      const header = /^ {2}(\S+) \[/.exec(line);
      if (header?.[1] !== undefined) scenario = header[1];
      else if (line.startsWith("    ") && line.includes(marker)) names.add(scenario);
    }
    return [...names];
  }

  /** The metric lines of one scenario's block in the printed output. */
  function metricLines(out: string, scenario: string): string[] {
    const lines = out.split("\n");
    const start = lines.findIndex((line) => line.trim().startsWith(`${scenario} [`));
    if (start === -1) throw new Error(`no ${scenario} block in:\n${out}`);
    const block: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (!line.startsWith("    ")) break;
      block.push(line);
    }
    return block;
  }

  it("a clean rerun shows 0 regressions; a regressed core flags updateOne and nothing it does not touch", () => {
    const before = existsSync(repoResults) ? readdirSync(repoResults) : [];

    const baseline = bench({});
    expect(baseline.code).toBe(0);
    expect(baseline.out).toMatch(/this one is the baseline/);

    const clean = bench({});
    expect(clean.code).toBe(0);
    expect(clean.out).toContain(": 0 regression(s)");
    expect(clean.out).not.toContain("REGRESSION");
    // Not passing on the tolerance alone: a clean rerun stays inside the spread on
    // almost every scenario. Ten measured clean reruns drifted on at most one, always
    // cold start (about 6%), so that one may drift and no other.
    expect(scenariosWith(clean.out, "drift (").filter((name) => name !== "cold-start")).toEqual([]);

    const regressed = bench({ FAST_BENCH_SELF_CORE: regressedCore });
    expect(regressed.code).toBe(0);
    expect(regressed.out).toMatch(/this run is not a baseline/);
    const updateOne = regressed.out
      .split("\n")
      .filter((line) => line.trim().startsWith("updateOne:"));
    expect(updateOne.length).toBeGreaterThan(0);
    for (const line of updateOne) expect(line).toContain("REGRESSION");
    // The fixture swaps state(); the bundle and the cold-start child never load it.
    for (const scenario of ["bundle/counter-app", "cold-start"]) {
      for (const line of metricLines(regressed.out, scenario)) {
        expect(line).not.toContain("REGRESSION");
      }
    }

    const files = readdirSync(dir);
    expect(files).toHaveLength(3);
    for (const file of files) {
      expect(validateResult(JSON.parse(readFileSync(join(dir, file), "utf8"))).ok).toBe(true);
    }
    expect(existsSync(repoResults) ? readdirSync(repoResults) : []).toEqual(before);
  }, 180_000);
});
