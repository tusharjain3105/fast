import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { captureCommit, parseBenchArgs, runBench, runScenario } from "../src/runner";
import type { Suite, SuiteContext } from "../src/runner";
import { validateResult } from "../src/schema";

// ---------------------------------------------------------------------------
// Task 1: runner, warmup, CLI arguments and the bun run bench entry point
// ---------------------------------------------------------------------------

describe("runner: runScenario", () => {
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

  it("records each metric's tolerance, 0 when the scenario declares none", async () => {
    const result = await runScenario({
      name: "tolerances",
      framework: { name: "fast", version: "1.0.1" },
      warmup: 0,
      iterations: 1,
      metrics: {
        time: { unit: "ms", better: "lower", tolerance: 0.1 },
        bytes: { unit: "bytes", better: "lower" },
      },
      run: () => ({ time: 1, bytes: 10 }),
    });
    expect(result.metrics.time?.tolerance).toBe(0.1);
    expect(result.metrics.bytes?.tolerance).toBe(0);
  });

  it("a run that omits a declared metric: throws naming it", async () => {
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

  it("iterations: 0: throws naming the scenario, instead of a bare 'no samples'", async () => {
    await expect(
      runScenario({
        name: "empty",
        framework: { name: "fast", version: "1.0.1" },
        warmup: 0,
        iterations: 0,
        metrics: { time: { unit: "ms", better: "lower" } },
        run: () => ({ time: 1 }),
      }),
    ).rejects.toThrow(/scenario "empty".*iterations must be at least 1/);
  });
});

// ---------------------------------------------------------------------------
// Task 3: imported samples, and setup/teardown around a scenario
// ---------------------------------------------------------------------------

describe("runner: imported and hosted scenarios", () => {
  it("an imported scenario keeps its samples and records the warmup the outside tool did", async () => {
    const result = await runScenario({
      name: "jfb/01_run1k",
      framework: { name: "solid", version: "1.9.3" },
      runtime: { name: "chromium", version: "149" },
      warmup: 5,
      metrics: { total: { unit: "ms", better: "lower", tolerance: 0.2 } },
      samples: { total: [30, 10, 20] },
    });
    expect(result.warmup).toBe(5);
    expect(result.runtime).toEqual({ name: "chromium", version: "149" });
    expect(result.metrics.total?.samples).toBe(3);
    expect(result.metrics.total?.median).toBe(20);
    expect(result.metrics.total?.tolerance).toBe(0.2);
  });

  it("an imported scenario missing a declared metric: throws naming it", async () => {
    await expect(
      runScenario({
        name: "imported",
        framework: { name: "fast", version: "1" },
        warmup: 0,
        metrics: { total: { unit: "ms", better: "lower" } },
        samples: {},
      }),
    ).rejects.toThrow(/scenario "imported".*total/);
  });

  it("setup runs before the warmup and teardown after the last run", async () => {
    const events: string[] = [];
    await runScenario({
      name: "hosted",
      framework: { name: "hono", version: "4" },
      warmup: 1,
      iterations: 2,
      metrics: { time: { unit: "ms", better: "lower" } },
      setup: () => {
        events.push("setup");
      },
      teardown: () => {
        events.push("teardown");
      },
      run: () => {
        events.push("run");
        return { time: 1 };
      },
    });
    expect(events).toEqual(["setup", "run", "run", "run", "teardown"]);
  });

  it("a run that throws: teardown still runs, so no server is left behind", async () => {
    let tornDown = false;
    await expect(
      runScenario({
        name: "failing",
        framework: { name: "hono", version: "4" },
        warmup: 0,
        iterations: 1,
        metrics: { time: { unit: "ms", better: "lower" } },
        teardown: () => {
          tornDown = true;
        },
        run: () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");
    expect(tornDown).toBe(true);
  });
});

describe("runner: captureCommit", () => {
  let repo = "";

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "fast-bench-git-"));
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  // A git hook exports GIT_DIR and GIT_INDEX_FILE; inheriting them would point these
  // commands at the outer repository instead of the temp one.
  function git(...args: string[]): string {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
    );
    const proc = Bun.spawnSync(["git", ...args], { cwd: repo, env });
    if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
    return proc.stdout.toString().trim();
  }

  it("not a git checkout: null sha, not dirty", () => {
    expect(captureCommit(repo)).toEqual({ sha: null, dirty: false });
  });

  it("records HEAD and whether the tree is dirty", () => {
    git("init", "-q");
    writeFileSync(join(repo, "a.txt"), "one\n");
    git("add", "a.txt");
    git("-c", "user.name=bench", "-c", "user.email=bench@example.com", "commit", "-q", "-m", "one");
    const sha = git("rev-parse", "HEAD");
    expect(captureCommit(repo)).toEqual({ sha, dirty: false });
    writeFileSync(join(repo, "a.txt"), "two\n");
    expect(captureCommit(repo)).toEqual({ sha, dirty: true });
  });

  it("GIT_DIR from a surrounding hook: still reads the repository at cwd", () => {
    git("init", "-q");
    writeFileSync(join(repo, "a.txt"), "one\n");
    git("add", "a.txt");
    git("-c", "user.name=bench", "-c", "user.email=bench@example.com", "commit", "-q", "-m", "one");
    const sha = git("rev-parse", "HEAD");
    const saved = process.env.GIT_DIR;
    process.env.GIT_DIR = join(tmpdir(), "not-a-repo");
    try {
      expect(captureCommit(repo)).toEqual({ sha, dirty: false });
    } finally {
      if (saved === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved;
    }
  });
});

describe("bench: kept out of the root workspaces", () => {
  it("no root workspace glob matches bench/, so its dependencies never reach bun.lock", () => {
    const repoRoot = join(import.meta.dir, "..", "..", "..");
    const root = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      workspaces: string[];
    };
    expect(root.workspaces.length).toBeGreaterThan(0);
    for (const pattern of root.workspaces) {
      const glob = new Bun.Glob(pattern);
      for (const path of ["bench", "bench/harness", "bench/suites/app", "bench/suites/app/next"]) {
        expect(glob.match(path)).toBe(false);
      }
    }
  });
});

describe("runner: parseBenchArgs", () => {
  it("no arguments: every suite, no filters", () => {
    expect(parseBenchArgs([])).toEqual({
      suites: [],
      only: [],
      runtime: null,
      routes: [],
      connections: [],
      durationSeconds: null,
      batteries: true,
      against: null,
      likeForLike: false,
      quick: false,
    });
  });

  it("--like-for-like goes with --against only", () => {
    expect(parseBenchArgs(["--against", "elysia", "--like-for-like"]).likeForLike).toBe(true);
    expect(() => parseBenchArgs(["server", "--like-for-like"])).toThrow("--only");
  });

  it("--against names the rival and --quick asks for the short run", () => {
    expect(parseBenchArgs(["server", "--against", "elysia", "--quick"])).toMatchObject({
      suites: ["server"],
      against: "elysia",
      quick: true,
    });
  });

  it("--against with no suite named: runs the server suite", () => {
    expect(parseBenchArgs(["--against", "elysia"]).suites).toEqual(["server"]);
  });

  it("--against with another suite named: throws", () => {
    expect(() => parseBenchArgs(["dom", "--against", "elysia"])).toThrow(
      /--against runs the server suite only/,
    );
    expect(() => parseBenchArgs(["server", "client", "--against", "elysia"])).toThrow(
      /--against runs the server suite only/,
    );
  });

  it("--against with --only, or against fast itself: throws", () => {
    expect(() => parseBenchArgs(["--against", "elysia", "--only", "hono"])).toThrow(/--only/);
    expect(() => parseBenchArgs(["--against", "fast"])).toThrow(/--against/);
  });

  it("suite names, --only and --runtime", () => {
    expect(parseBenchArgs(["app", "--only", "next,fast", "--runtime", "bun"])).toMatchObject({
      suites: ["app"],
      only: ["next", "fast"],
      runtime: "bun",
    });
  });

  it("--routes, --connections, --duration and --no-batteries", () => {
    expect(
      parseBenchArgs([
        "server",
        "--routes",
        "ssr, json",
        "--connections",
        "50",
        "--duration",
        "60",
        "--no-batteries",
      ]),
    ).toMatchObject({
      routes: ["ssr", "json"],
      connections: [50],
      durationSeconds: 60,
      batteries: false,
    });
  });

  it("a duration or connection count that is not a positive whole number: throws", () => {
    expect(() => parseBenchArgs(["--duration", "0"])).toThrow(/--duration/);
    expect(() => parseBenchArgs(["--duration", "1.5"])).toThrow(/--duration/);
    expect(() => parseBenchArgs(["--connections", "50,abc"])).toThrow(/--connections/);
  });

  it("an unknown runtime: throws", () => {
    expect(() => parseBenchArgs(["--runtime", "deno"])).toThrow(/node or bun/);
  });
});

describe("runner: runBench", () => {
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

  it("no suites registered: clear message, exit 0, nothing written", async () => {
    const code = await runBench({ argv: [], suites: [], resultsDir: dir, log });
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/No benchmark suites are registered yet/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("an unknown suite name with none registered: exits 1, not the empty-registry 0", async () => {
    const code = await runBench({ argv: ["bogus"], suites: [], resultsDir: dir, log });
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(/Unknown suite\(s\): bogus\. Registered: none\./);
  });

  it("the summary counts regressions; an unchanged or improved run prints no REGRESSION", async () => {
    let sample = 10;
    const suite = fixtureSuite(() => sample);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });

    lines = [];
    await Bun.sleep(2);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    expect(lines.join("\n")).toContain(": 0 regression(s)");
    expect(lines.join("\n")).not.toContain("REGRESSION");

    lines = [];
    sample = 5;
    await Bun.sleep(2);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    expect(lines.join("\n")).toContain("improved");
    expect(lines.join("\n")).toContain(": 0 regression(s)");
    expect(lines.join("\n")).not.toContain("REGRESSION");

    lines = [];
    sample = 50;
    await Bun.sleep(2);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    expect(lines.join("\n")).toContain(": 1 regression(s)");
    expect(lines.join("\n")).toContain("REGRESSION");
  });

  it("a filtered run does not become the baseline: the next full run still catches a Fast regression", async () => {
    const samples: Record<string, number> = { fast: 10, next: 10 };
    const suite: Suite = {
      name: "pair",
      scenarios: () =>
        ["fast", "next"].map((name) => ({
          name: "work",
          framework: { name, version: "1.0.0" },
          warmup: 0,
          iterations: 3,
          metrics: { time: { unit: "ms", better: "lower" as const } },
          run: () => ({ time: samples[name] ?? 0 }),
        })),
    };
    await runBench({ argv: ["pair"], suites: [suite], resultsDir: dir, log });
    await Bun.sleep(2);
    await runBench({ argv: ["pair", "--only", "next"], suites: [suite], resultsDir: dir, log });

    lines = [];
    samples.fast = 20;
    await Bun.sleep(2);
    await runBench({ argv: ["pair"], suites: [suite], resultsDir: dir, log });
    const output = lines.join("\n");
    expect(output).toContain(": 1 regression(s)");
    const fastLine = lines.findIndex((line) => line.includes("work [fast"));
    expect(lines[fastLine + 1]).toContain("REGRESSION");
    expect(lines[fastLine + 3] ?? "").not.toContain("REGRESSION");
  });

  it("records the suite's mode, overrides and environment in the saved result", async () => {
    const suite: Suite = {
      ...fixtureSuite(() => 1),
      conditions: () => ({
        mode: "quick",
        overrides: { core: "fixture.ts" },
        environment: { "happy-dom": "20.14.6" },
      }),
    };
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0] ?? ""), "utf8")) as {
      mode: string;
      overrides: Record<string, string>;
      environment: Record<string, string>;
    };
    expect(saved.mode).toBe("quick");
    expect(saved.overrides).toEqual({ core: "fixture.ts" });
    expect(saved.environment).toEqual({ "happy-dom": "20.14.6" });
    expect(lines.join("\n")).toMatch(/not a baseline/);
  });

  it("a run with overrides is compared, but the next clean run compares with the clean one", async () => {
    let sample = 10;
    let overrides: Record<string, string> = {};
    const suite: Suite = { ...fixtureSuite(() => sample), conditions: () => ({ overrides }) };
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });

    lines = [];
    sample = 50;
    overrides = { core: "regressed.ts" };
    await Bun.sleep(2);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    expect(lines.join("\n")).toContain(": 1 regression(s)");

    lines = [];
    sample = 10;
    overrides = {};
    await Bun.sleep(2);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    expect(lines.join("\n")).toContain(": 0 regression(s)");
    expect(lines.join("\n")).not.toContain("improved");
  });

  function toleratedSuite(sampleFor: () => number): Suite {
    return {
      name: "tolerated",
      scenarios: () => [
        {
          name: "work",
          framework: { name: "fast", version: "1.0.1" },
          warmup: 0,
          iterations: 3,
          metrics: { time: { unit: "ms", better: "lower", tolerance: 0.2 } },
          run: () => ({ time: sampleFor() }),
        },
      ],
    };
  }

  it("beyond the spread but within the tolerance: printed as drift, naming the tolerance", async () => {
    let sample = 10;
    const suite = toleratedSuite(() => sample);
    await runBench({ argv: ["tolerated"], suites: [suite], resultsDir: dir, log });

    lines = [];
    sample = 11;
    await Bun.sleep(2);
    await runBench({ argv: ["tolerated"], suites: [suite], resultsDir: dir, log });
    const drift = lines.find((line) => line.trim().startsWith("time:")) ?? "";
    expect(drift).toContain("(threshold 2.00, tolerance 20%)");
    expect(drift).toContain("drift (within 20%)");
    expect(drift).not.toContain("REGRESSION");
    expect(lines.join("\n")).toContain(": 0 regression(s)");

    lines = [];
    sample = 14;
    await Bun.sleep(2);
    await runBench({ argv: ["tolerated"], suites: [suite], resultsDir: dir, log });
    const regression = lines.find((line) => line.trim().startsWith("time:")) ?? "";
    expect(regression).toContain("tolerance 20%");
    expect(regression).toContain("REGRESSION");
  });

  it("a threshold set by the spread says so", async () => {
    let sample = 10;
    const suite = fixtureSuite(() => sample);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    lines = [];
    sample = 11;
    await Bun.sleep(2);
    await runBench({ argv: ["fixture"], suites: [suite], resultsDir: dir, log });
    expect(lines.find((line) => line.trim().startsWith("time:"))).toContain(
      "(threshold 0.00, spread)",
    );
  });

  it("a baseline from another environment: warns on every affected scenario, naming both", async () => {
    let version = "20.8.9";
    const suite: Suite = {
      name: "envs",
      scenarios: () =>
        ["first", "second"].map((name) => ({
          name,
          framework: { name: "fast", version: "1.0.1" },
          warmup: 0,
          iterations: 1,
          metrics: { time: { unit: "ms", better: "lower" as const } },
          run: () => ({ time: 1 }),
        })),
      conditions: () => ({ environment: { "happy-dom": version } }),
    };
    await runBench({ argv: ["envs"], suites: [suite], resultsDir: dir, log });

    lines = [];
    await Bun.sleep(2);
    await runBench({ argv: ["envs"], suites: [suite], resultsDir: dir, log });
    expect(lines.join("\n")).not.toMatch(/environment differs/);

    lines = [];
    version = "20.14.6";
    await Bun.sleep(2);
    await runBench({ argv: ["envs"], suites: [suite], resultsDir: dir, log });
    const warnings = lines.filter((line) => line.includes("environment differs"));
    expect(warnings).toHaveLength(2);
    for (const warning of warnings) {
      expect(warning).toContain("happy-dom 20.8.9 in the baseline, 20.14.6 now");
    }
  });

  it("an unknown suite name: lists the registered ones and exits 1", async () => {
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

  it("a run the load guard flagged: printed with the threshold, not saved, exit 1", async () => {
    const suite: Suite = {
      name: "noisy",
      scenarios: () => [
        {
          name: "work",
          framework: { name: "fast", version: "1.0.1" },
          warmup: 0,
          iterations: 1,
          metrics: { time: { unit: "ms", better: "lower" } },
          run: () => ({ time: 1 }),
        },
      ],
      conditions: () => ({
        load: { threshold: 5, records: [{ label: "fast work", before: 9, after: 9 }] },
        invalid: ["fast work: load 9.00 before the run, above 5.00"],
      }),
    };
    const code = await runBench({ argv: ["noisy"], suites: [suite], resultsDir: dir, log });
    expect(code).toBe(1);
    expect(readdirSync(dir)).toEqual([]);
    const out = lines.join("\n");
    expect(out).toContain("fast work: load 9.00 before the run, above 5.00");
    expect(out).toMatch(/not saved: the machine was busy \(load guard threshold 5\.00\)/);
  });

  it("a suite that excluded a framework: a loud EXCLUDED summary, still saved, exit 1", async () => {
    const suite: Suite = {
      name: "partial",
      scenarios: () => [],
      conditions: () => ({ excluded: ["fast: fails conformance"] }),
    };
    const code = await runBench({ argv: ["partial"], suites: [suite], resultsDir: dir, log });
    expect(code).toBe(1);
    expect(readdirSync(dir)).toHaveLength(1);
    expect(lines.join("\n")).toMatch(
      /EXCLUDED 1 framework\(s\), not measured: fast: fails conformance/,
    );
  });

  it("a guarded run that stayed quiet: saved with its load records", async () => {
    const suite: Suite = {
      name: "quiet",
      scenarios: () => [],
      conditions: () => ({
        load: { threshold: 5, records: [{ label: "fast work", before: 2, after: 3 }] },
        invalid: [],
      }),
    };
    expect(await runBench({ argv: ["quiet"], suites: [suite], resultsDir: dir, log })).toBe(0);
    const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0] ?? ""), "utf8"));
    expect(validateResult(saved).ok).toBe(true);
    expect(saved.load).toEqual({
      threshold: 5,
      records: [{ label: "fast work", before: 2, after: 3 }],
    });
  });

  it("hands the suite the run's log, so a suite can print as it goes", async () => {
    const suite: Suite = {
      name: "talking",
      scenarios: (context) => {
        context.log("machine load 1.00");
        return [];
      },
    };
    await runBench({ argv: ["talking"], suites: [suite], resultsDir: dir, log });
    expect(lines).toContain("machine load 1.00");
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

// ---------------------------------------------------------------------------
// PRD-153 task 1: --against runs Fast and one rival and exits on a loss
// ---------------------------------------------------------------------------

describe("runner: runBench --against", () => {
  let dir = "";
  let lines: string[] = [];
  const log = (line: string): void => {
    lines.push(line);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-bench-against-"));
    lines = [];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function rivalSuite(
    rps: Record<string, number>,
    seen: SuiteContext[] = [],
    invalid: string[] = [],
  ): Suite {
    return {
      name: "server",
      frameworks: ["fast", "elysia", "hono"],
      conditions: () => ({ invalid }),
      scenarios: (context) => {
        seen.push(context);
        return Object.entries(rps).map(([framework, value]) => ({
          name: "json/c=50",
          framework: { name: framework, version: "1.0.0" },
          warmup: 0,
          iterations: 1,
          metrics: { rps: { unit: "req/s", better: "higher" as const } },
          run: () => ({ rps: value }),
        }));
      },
    };
  }

  it("runs only Fast and the rival, and hands the suite --against and --quick", async () => {
    const seen: SuiteContext[] = [];
    const suite = rivalSuite({ fast: 110, elysia: 100, hono: 500 }, seen);
    const code = await runBench({
      argv: ["server", "--against", "elysia", "--quick"],
      suites: [suite],
      resultsDir: dir,
      log,
    });
    expect(code).toBe(0);
    expect(seen[0]).toMatchObject({ only: ["fast", "elysia"], against: "elysia", quick: true });
    const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0] ?? ""), "utf8")) as {
      scenarios: { framework: { name: string } }[];
    };
    expect(saved.scenarios.map((scenario) => scenario.framework.name)).toEqual(["fast", "elysia"]);
    expect(lines.join("\n")).toMatch(/json\/c=50 +fast +110 +elysia +100 +1\.10 ±0\.00 +ok/);
  });

  it("--like-for-like: also runs fast-defaults-off and prints its rows outside the verdict", async () => {
    const seen: SuiteContext[] = [];
    const code = await runBench({
      argv: ["server", "--against", "elysia", "--like-for-like"],
      suites: [rivalSuite({ fast: 110, elysia: 100, "fast-defaults-off": 90 }, seen)],
      resultsDir: dir,
      log,
    });
    // The like-for-like loss does not fail the check: only the default comparison decides.
    expect(code).toBe(0);
    expect(seen[0]?.only).toEqual(["fast", "elysia", "fast-defaults-off"]);
    const output = lines.join("\n");
    expect(output).toMatch(/internal, not in the verdict and never saved: fast-defaults-off/);
    expect(output).toMatch(/json\/c=50 +fast +90 +elysia +100 +0\.90 ±0\.00 +LOSS/);
    const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0] ?? ""), "utf8")) as {
      scenarios: { framework: { name: string } }[];
    };
    expect(saved.scenarios.map((scenario) => scenario.framework.name)).toEqual(["fast", "elysia"]);
    expect(output).toMatch(/1 internal scenario\(s\) \(fast-defaults-off\): not saved/);
  });

  it("with a secure variant: the headline is Fast against it, plain Elysia printed out of the box", async () => {
    const seen: SuiteContext[] = [];
    const suite = {
      ...rivalSuite({ fast: 110, "elysia-secure": 120, elysia: 100 }, seen),
      frameworks: ["fast", "elysia", "elysia-secure"],
    };
    const code = await runBench({
      argv: ["server", "--against", "elysia"],
      suites: [suite],
      resultsDir: dir,
      log,
    });
    // Behind the secure variant beyond the spread: the headline decides, so it fails.
    expect(code).toBe(1);
    expect(seen[0]?.only).toEqual(["fast", "elysia-secure", "elysia"]);
    const output = lines.join("\n");
    expect(output).toMatch(
      /equal security: fast against elysia-secure[\s\S]*json\/c=50 +fast +110 +elysia-secure +120 +0\.92 ±0\.00 +LOSS/,
    );
    expect(output).toMatch(
      /out of the box, not in the verdict: fast against elysia:\n +json\/c=50 +fast +110 +elysia +100 +1\.10/,
    );
  });

  it("Fast behind beyond the spread: prints LOSS and exits 1", async () => {
    const code = await runBench({
      argv: ["server", "--against", "elysia"],
      suites: [rivalSuite({ fast: 80, elysia: 100 })],
      resultsDir: dir,
      log,
    });
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(
      /LOSS[\s\S]*1 loss\(es\) beyond the spread, 0 missing, 0 failed: FAIL/,
    );
  });

  it("the rival excluded from the run: exits 1, a check with nothing to compare never passes", async () => {
    const code = await runBench({
      argv: ["server", "--against", "elysia"],
      suites: [rivalSuite({ fast: 100 })],
      resultsDir: dir,
      log,
    });
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(/MISSING/);
  });

  it("an unknown rival: throws before running anything, naming the known ones", async () => {
    const seen: SuiteContext[] = [];
    const code = await runBench({
      argv: ["--against", "elysai"],
      suites: [rivalSuite({ fast: 100 }, seen)],
      resultsDir: dir,
      log,
    });
    expect(code).toBe(1);
    expect(seen).toEqual([]);
    expect(lines).toContain('unknown rival "elysai"; known: elysia, hono');
  });

  it("the load guard tripped: no verdict table, one line saying the comparison is void, exits 1", async () => {
    const code = await runBench({
      argv: ["server", "--against", "elysia"],
      suites: [rivalSuite({ fast: 110, elysia: 100 }, [], ["load 9.0 above 4.0"])],
      resultsDir: dir,
      log,
    });
    expect(code).toBe(1);
    const output = lines.join("\n");
    expect(output).not.toMatch(/fast against elysia/);
    expect(output).toMatch(/comparison with elysia is void: the machine was busy/);
  });
});

describe("bun run bench: entry point", () => {
  const repoRoot = join(import.meta.dir, "..", "..", "..");
  const repoResults = join(repoRoot, "bench", "results");
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-bench-cli-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function repoResultFiles(): string[] {
    return existsSync(repoResults) ? readdirSync(repoResults) : [];
  }

  // Never a real run from `bun test`: an unknown suite exits before any scenario,
  // and FAST_BENCH_RESULTS_DIR keeps even that away from bench/results/.
  it("an unknown suite: lists the registered suites (self, client, server), exits 1, writes nothing", () => {
    const before = repoResultFiles();
    const proc = Bun.spawnSync(["bun", "run", "bench", "no-such-suite"], {
      cwd: repoRoot,
      env: { ...process.env, FAST_BENCH_RESULTS_DIR: dir },
    });
    expect(proc.exitCode).toBe(1);
    expect(proc.stdout.toString()).toMatch(
      /Unknown suite\(s\): no-such-suite\. Registered: self, client, server\./,
    );
    expect(readdirSync(dir)).toEqual([]);
    expect(repoResultFiles()).toEqual(before);
  });
});
