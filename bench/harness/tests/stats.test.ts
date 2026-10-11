import { describe, expect, it } from "bun:test";

import { median, percentile, spread, summarize } from "../src/stats";

// ---------------------------------------------------------------------------
// Task 1: stats
// ---------------------------------------------------------------------------

describe("stats — median", () => {
  it("odd count — returns the middle sample", () => {
    expect(median([5, 1, 3])).toBe(3);
  });

  it("even count — averages the two middle samples", () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("does not reorder the caller's array", () => {
    const samples = [3, 1, 2];
    median(samples);
    expect(samples).toEqual([3, 1, 2]);
  });

  it("empty input — throws", () => {
    expect(() => median([])).toThrow(/no samples/);
  });
});

describe("stats — percentile", () => {
  it("interpolates linearly between ranks", () => {
    const samples = Array.from({ length: 101 }, (_, index) => index);
    expect(percentile(samples, 95)).toBe(95);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBeCloseTo(9.55, 10);
  });

  it("single sample — every percentile is that sample", () => {
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([7], 0)).toBe(7);
  });

  it("out of range — throws", () => {
    expect(() => percentile([1, 2], 101)).toThrow(/between 0 and 100/);
    expect(() => percentile([1, 2], -1)).toThrow(/between 0 and 100/);
  });
});

describe("stats — spread", () => {
  it("is the interquartile range, p75 minus p25", () => {
    expect(spread([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe(4);
  });

  it("identical samples — zero", () => {
    expect(spread([2, 2, 2, 2])).toBe(0);
  });

  it("one outlier barely moves it", () => {
    expect(spread([10, 10, 11, 11, 12, 12, 1000])).toBeLessThan(2);
  });
});

describe("stats — summarize", () => {
  it("reports sample count, median, p95 and spread", () => {
    const summary = summarize([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(summary).toEqual({
      samples: 9,
      median: 5,
      p95: percentile([1, 2, 3, 4, 5, 6, 7, 8, 9], 95),
      spread: 4,
      min: 1,
      max: 9,
    });
  });

  it("rejects non-finite samples — a NaN timing is a broken scenario, not data", () => {
    expect(() => summarize([1, Number.NaN])).toThrow(/finite/);
    expect(() => summarize([1, Number.POSITIVE_INFINITY])).toThrow(/finite/);
  });
});
