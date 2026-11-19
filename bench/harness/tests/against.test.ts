import { describe, expect, it } from "bun:test";

import {
  againstFailed,
  compareAgainst,
  formatAgainst,
  formatLikeForLike,
  LIKE_FOR_LIKE,
} from "../src/against";
import type { MetricResult, ScenarioResult } from "../src/schema";

function rps(median: number, spread: number): MetricResult {
  return {
    unit: "req/s",
    better: "higher",
    tolerance: 0.2,
    samples: 3,
    median,
    p95: median,
    spread,
    min: median,
    max: median,
  };
}

function result(scenario: string, framework: string, median: number, spread = 0): ScenarioResult {
  return {
    scenario,
    framework: { name: framework, version: "1.0.0" },
    runtime: { name: "bun", version: Bun.version },
    warmup: 1,
    metrics: { rps: rps(median, spread) },
  };
}

// ---------------------------------------------------------------------------
// PRD-153 task 1: --against, the Fast/rival ratio per route
// ---------------------------------------------------------------------------

describe("against: compareAgainst", () => {
  it("pairs Fast with the rival per scenario, in run order, and divides their medians", () => {
    const rows = compareAgainst(
      [
        result("json/c=50", "fast", 60_000),
        result("json/c=50", "elysia", 50_000),
        result("ssr/c=50", "fast", 20_000),
        result("ssr/c=50", "elysia", 25_000),
      ],
      "elysia",
    );
    expect(rows.map((row) => [row.scenario, row.ratio])).toEqual([
      ["json/c=50", 1.2],
      ["ssr/c=50", 0.8],
    ]);
  });

  it("the ratio's spread is the ratio times the two relative spreads in quadrature", () => {
    const [row] = compareAgainst(
      [result("json/c=50", "fast", 50_000, 1_000), result("json/c=50", "elysia", 40_000, 2_000)],
      "elysia",
    );
    // 1.25 * sqrt(0.02^2 + 0.05^2)
    expect(row?.spread).toBeCloseTo(1.25 * Math.sqrt(0.0029), 10);
  });

  it("an 8% loss with 5% spreads on both sides: loss, though the summed spreads would cover it", () => {
    const [row] = compareAgainst(
      [result("json/c=50", "fast", 92, 4.6), result("json/c=50", "elysia", 100, 5)],
      "elysia",
    );
    expect(row?.status).toBe("loss");
  });

  it("single-sample runs (IQR 0): spread 0, so any ratio below 1.0 is a loss", () => {
    const [row] = compareAgainst(
      [result("json/c=50", "fast", 99, 0), result("json/c=50", "elysia", 100, 0)],
      "elysia",
    );
    expect(row?.spread).toBe(0);
    expect(row?.status).toBe("loss");
  });

  it("a median of 0 on either side: failed, not missing", () => {
    const rows = compareAgainst(
      [
        result("a/c=50", "fast", 0),
        result("a/c=50", "elysia", 100),
        result("b/c=50", "fast", 100),
        result("b/c=50", "elysia", 0),
      ],
      "elysia",
    );
    expect(rows.map((row) => [row.status, row.ratio])).toEqual([
      ["failed", null],
      ["failed", null],
    ]);
    expect(againstFailed(rows)).toBe(true);
    const lines = formatAgainst(rows, "elysia");
    expect(lines[1]).toMatch(/a\/c=50 +fast +0 +elysia +100 +- +FAILED \(fast 0 rps\)$/);
    expect(lines[2]).toMatch(/b\/c=50 +fast +100 +elysia +0 +- +FAILED \(elysia 0 rps\)$/);
    expect(lines.at(-1)).toBe("  0 loss(es) beyond the spread, 0 missing, 2 failed: FAIL");
  });

  it("at or above 1.0: ok; below 1.0 but within the spread: within spread; beyond it: loss", () => {
    const rows = compareAgainst(
      [
        result("ahead/c=50", "fast", 100, 0),
        result("ahead/c=50", "elysia", 100, 0),
        result("close/c=50", "fast", 98, 2),
        result("close/c=50", "elysia", 100, 2),
        result("behind/c=50", "fast", 90, 2),
        result("behind/c=50", "elysia", 100, 2),
      ],
      "elysia",
    );
    expect(rows.map((row) => row.status)).toEqual(["ok", "within spread", "loss"]);
  });

  it("a scenario only one side ran: missing, so an excluded framework cannot pass the check", () => {
    const rows = compareAgainst(
      [result("json/c=50", "fast", 100), result("me/c=50", "elysia", 100)],
      "elysia",
    );
    expect(rows.map((row) => [row.scenario, row.status, row.ratio])).toEqual([
      ["json/c=50", "missing", null],
      ["me/c=50", "missing", null],
    ]);
  });

  it("ignores other frameworks and scenarios without the metric", () => {
    const noRps: ScenarioResult = { ...result("x/c=50", "fast", 1), metrics: {} };
    const rows = compareAgainst(
      [
        result("json/c=50", "fast", 100),
        result("json/c=50", "hono", 300),
        result("json/c=50", "elysia", 100),
        noRps,
      ],
      "elysia",
    );
    expect(rows.map((row) => row.scenario)).toEqual(["json/c=50"]);
  });
});

describe("against: againstFailed and formatAgainst", () => {
  it("fails on a loss or a missing side, not on ok or within-spread rows", () => {
    const ok = compareAgainst(
      [
        result("a/c=50", "fast", 100),
        result("a/c=50", "elysia", 99),
        result("b/c=50", "fast", 98, 2),
        result("b/c=50", "elysia", 100, 2),
      ],
      "elysia",
    );
    expect(againstFailed(ok)).toBe(false);
    const loss = compareAgainst(
      [result("a/c=50", "fast", 80), result("a/c=50", "elysia", 100)],
      "elysia",
    );
    expect(againstFailed(loss)).toBe(true);
    const missing = compareAgainst([result("a/c=50", "fast", 80)], "elysia");
    expect(againstFailed(missing)).toBe(true);
  });

  it("no rows at all: failed, since nothing was compared", () => {
    expect(againstFailed([])).toBe(true);
  });

  it("prints one line per route with both throughputs, the ratio, its spread and the verdict", () => {
    const lines = formatAgainst(
      compareAgainst(
        [
          result("json/c=50", "fast", 71_200, 700),
          result("json/c=50", "elysia", 69_800, 700),
          result("params/c=50", "fast", 42_300, 400),
          result("params/c=50", "elysia", 69_000, 700),
        ],
        "elysia",
      ),
      "elysia",
    );
    expect(lines[0]).toBe("fast against elysia (rps, median of each run; ratio fast/elysia):");
    expect(lines[1]).toMatch(/^ {2}json\/c=50 +fast +71\.2k +elysia +69\.8k +1\.02 ±0\.01 +ok$/);
    expect(lines[2]).toMatch(
      /^ {2}params\/c=50 +fast +42\.3k +elysia +69\.0k +0\.61 ±0\.01 +LOSS$/,
    );
    expect(lines.at(-1)).toBe("  1 loss(es) beyond the spread, 0 missing, 0 failed: FAIL");
  });

  it("a missing side prints as such", () => {
    const lines = formatAgainst(
      compareAgainst([result("me/c=50", "fast", 100)], "elysia"),
      "elysia",
    );
    expect(lines[1]).toMatch(/me\/c=50 +fast +100 +elysia +- +- +MISSING/);
    expect(lines.at(-1)).toBe("  0 loss(es) beyond the spread, 1 missing, 0 failed: FAIL");
  });
});

// ---------------------------------------------------------------------------
// PRD-153 task 5: the like-for-like row
// ---------------------------------------------------------------------------

describe("against: the like-for-like row", () => {
  it("compares the defaults-off apps with the rival, leaving default Fast out", () => {
    const results = [
      result("json/c=50", "fast", 90_000),
      result("json/c=50", LIKE_FOR_LIKE, 120_000),
      result("json/c=50", "elysia", 100_000),
    ];
    expect(compareAgainst(results, "elysia")[0]?.ratio).toBe(0.9);
    expect(compareAgainst(results, "elysia", "rps", LIKE_FOR_LIKE)[0]?.ratio).toBe(1.2);
  });

  it("is labelled as such, names what is off, and has no verdict line", () => {
    const rows = compareAgainst(
      [result("json/c=50", LIKE_FOR_LIKE, 120_000), result("json/c=50", "elysia", 100_000)],
      "elysia",
      "rps",
      LIKE_FOR_LIKE,
    );
    const lines = formatLikeForLike(rows, "elysia");
    expect(lines[0]).toContain("internal, not in the verdict and never saved");
    expect(lines[0]).toContain("security headers, CSP, CSRF and body limit off in fast.config.ts");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/json\/c=50 +fast +120\.0k +elysia +100\.0k +1\.20/);
  });
});
