import { describe, expect, it } from "bun:test";

import { coachesFor, railConfig } from "../../configs/rail.config";

const NONE = { first_ac: 0, second_ac: 0, third_ac: 0, sleeper: 0, chair_car: 0, first_class: 0 };

describe("railConfig: rules", () => {
  it("quota fractions sum to 1", () => {
    const total = Object.values(railConfig.quotaSplit).reduce((sum, part) => sum + part, 0);
    expect(total).toBeCloseTo(1, 10);
  });

  it("pins the spec's booking rules", () => {
    expect(railConfig.arpDays).toBe(120);
    expect(railConfig.holdMinutes).toBe(10);
    expect(railConfig.chartingHoursBefore).toBe(4);
    expect(railConfig.maxPassengers).toBe(6);
    expect(railConfig.tatkal).toEqual({ acOpens: "10:00", nonAcOpens: "11:00", maxPassengers: 4 });
  });
});

describe("coachesFor(): composition", () => {
  it("Rajdhani has AC classes only", () => {
    const classes = new Set(
      coachesFor("Raj", { ...NONE, first_ac: 1, second_ac: 1, third_ac: 1 }).map((c) => c.cls),
    );
    expect(classes.has("SL")).toBe(false);
    expect(classes.has("3A")).toBe(true);
  });

  it("filters a superfast train by its class flags", () => {
    const codes = coachesFor("SF", { ...NONE, sleeper: 1, third_ac: 1, second_ac: 1 }).map(
      (c) => c.code,
    );
    expect(codes).toContain("S1");
    expect(codes).toContain("B1");
    expect(codes).toContain("A1");
    expect(codes.some((code) => code.startsWith("H"))).toBe(false);
  });

  it("no flags at all: the full template", () => {
    expect(coachesFor("Exp", NONE).length).toBeGreaterThan(10);
  });

  it("coach codes are unique within a train", () => {
    for (const type of [
      "Raj",
      "Shtb",
      "JShtb",
      "Drnt",
      "GR",
      "SF",
      "Exp",
      "Mail",
      "SKr",
    ] as const) {
      const codes = coachesFor(type, NONE).map((c) => c.code);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it("berths come from the class", () => {
    const sleeper = coachesFor("SF", { ...NONE, sleeper: 1 })[0];
    expect(sleeper).toEqual({ code: "S1", cls: "SL", berths: 72 });
  });
});
