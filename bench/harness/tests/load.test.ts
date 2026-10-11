import { describe, expect, it } from "bun:test";

import { createLoadGuard, defaultLoadThreshold } from "../src/load";

// ---------------------------------------------------------------------------
// Task 3: the load guard around each framework's run
// ---------------------------------------------------------------------------

function fakeMachine(loads: number[]): {
  readLoad: () => number;
  sleep: (ms: number) => Promise<void>;
  slept: () => number;
} {
  let index = 0;
  let slept = 0;
  return {
    readLoad: () => loads[Math.min(index, loads.length - 1)] ?? 0,
    sleep: async (ms) => {
      slept += ms;
      index += 1;
    },
    slept: () => slept,
  };
}

describe("load guard — threshold", () => {
  it("defaults to half the cores, PRD-68's rule", () => {
    expect(defaultLoadThreshold(10)).toBe(5);
    expect(defaultLoadThreshold(8)).toBe(4);
  });

  it("describes itself in one printable line", () => {
    const guard = createLoadGuard({ threshold: 5, cores: 10, log: () => {} });
    expect(guard.describe()).toMatch(/1-minute load average.*at most 5\.00.*before and after/);
  });
});

describe("load guard — around a run", () => {
  it("a quiet machine — records before and after, no violation", async () => {
    const machine = fakeMachine([2, 2]);
    const lines: string[] = [];
    const guard = createLoadGuard({
      threshold: 5,
      cores: 10,
      log: (line) => lines.push(line),
      ...machine,
    });
    const value = await guard.around("hono plaintext/c=50", async () => 42);
    expect(value).toBe(42);
    expect(guard.records()).toEqual([{ label: "hono plaintext/c=50", before: 2, after: 2 }]);
    expect(guard.violations()).toEqual([]);
    expect(lines.join("\n")).toContain("hono plaintext/c=50");
  });

  it("waits for the suite's own load to drain before reading, up to the cooldown", async () => {
    const machine = fakeMachine([8, 7, 6, 4]);
    const guard = createLoadGuard({
      threshold: 5,
      cores: 10,
      log: () => {},
      cooldownMs: 60_000,
      pollMs: 5_000,
      ...machine,
    });
    await guard.around("fast", async () => {});
    expect(guard.records()[0]?.before).toBe(4);
    expect(machine.slept()).toBe(15_000);
    expect(guard.violations()).toEqual([]);
  });

  it("load that stays above the threshold through the cooldown — a violation naming run, load and threshold", async () => {
    const machine = fakeMachine([9]);
    const guard = createLoadGuard({
      threshold: 5,
      cores: 10,
      log: () => {},
      cooldownMs: 20_000,
      pollMs: 5_000,
      ...machine,
    });
    await guard.around("express-node ssr/c=1000", async () => {});
    expect(guard.violations()).toEqual([
      "express-node ssr/c=1000: load 9.00 before the run, above 5.00",
      "express-node ssr/c=1000: load 9.00 after the run, above 5.00",
    ]);
    expect(machine.slept()).toBe(40_000);
  });

  it("a run that throws — still recorded as far as it got, and the error passes through", async () => {
    const guard = createLoadGuard({ threshold: 5, cores: 10, log: () => {}, ...fakeMachine([1]) });
    await expect(
      guard.around("broken", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(guard.records()).toEqual([{ label: "broken", before: 1, after: 1 }]);
  });
});
