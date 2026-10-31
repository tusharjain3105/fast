import { describe, expect, it } from "bun:test";

import { decodeLegs, encodeLegs } from "../../server/domain/planner/trip-link";

describe("trip links", () => {
  it("round-trips a planned trip's legs", () => {
    const text = encodeLegs([
      { train: "12952", boardDate: "2026-12-10", fromCode: "NDLS", toCode: "BRC" },
      { train: "12952", boardDate: "2026-12-11", fromCode: "BRC", toCode: "BCT" },
    ]);
    expect(decodeLegs(text)).toEqual([
      { train: "12952", date: "2026-12-10", from: "NDLS", to: "BRC" },
      { train: "12952", date: "2026-12-11", from: "BRC", to: "BCT" },
    ]);
  });

  it("refuses anything else", () => {
    for (const bad of [
      "",
      "12952.2026-12-10.NDLS.BCT",
      "x.y.z.w~a.b.c.d",
      "12952.2026-12-10.<s>.BCT~12952.2026-12-10.BRC.BCT",
    ]) {
      expect(decodeLegs(bad)).toBeNull();
    }
  });
});
