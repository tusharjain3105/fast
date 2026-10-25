import { describe, expect, it } from "bun:test";

import { parseDuration } from "../../src/flow/duration";

describe("parseDuration(): flow durations", () => {
  it("parses each unit to milliseconds", () => {
    expect(parseDuration("250ms")).toBe(250);
    expect(parseDuration("30s")).toBe(30_000);
    expect(parseDuration("10m")).toBe(600_000);
    expect(parseDuration("1h")).toBe(3_600_000);
    expect(parseDuration("3d")).toBe(259_200_000);
    expect(parseDuration("2w")).toBe(1_209_600_000);
  });

  it("accepts a fractional amount", () => {
    expect(parseDuration("1.5h")).toBe(5_400_000);
  });

  it("invalid text: returns null", () => {
    for (const text of ["", "10", "10x", "m", "-1h", "1 h", "1hour"]) {
      expect(parseDuration(text)).toBeNull();
    }
  });
});
