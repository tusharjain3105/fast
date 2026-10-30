import { describe, expect, it } from "bun:test";

import { fareFor } from "../../server/domain/fares";

const rupees = (paise: number): number => paise / 100;

describe("fareFor()", () => {
  it("sleeper, 1384 km, general quota, express: base plus reservation, rounded up to 5", () => {
    const fare = fareFor({
      distanceKm: 1384,
      cls: "SL",
      quota: "GN",
      trainType: "Exp",
      passengers: 1,
    });
    // 0.50/km x 1384 = 692, + 20 reservation = 712 -> 715
    expect(rupees(fare.base)).toBe(692);
    expect(rupees(fare.reservation)).toBe(20);
    expect(rupees(fare.superfast)).toBe(0);
    expect(rupees(fare.gst)).toBe(0);
    expect(rupees(fare.perPassenger)).toBe(715);
  });

  it("3A on a Rajdhani adds superfast, catering and 5% GST", () => {
    const fare = fareFor({
      distanceKm: 1384,
      cls: "3A",
      quota: "GN",
      trainType: "Raj",
      passengers: 1,
    });
    // 1.30 x 1384 = 1799.2 + 40 + 45 + 250 catering = 2134.2; GST 5% = 106.71; 2240.91 -> 2245
    expect(rupees(fare.superfast)).toBe(45);
    expect(rupees(fare.catering)).toBe(250);
    expect(rupees(fare.gst)).toBeCloseTo(106.71, 2);
    expect(rupees(fare.perPassenger)).toBe(2245);
  });

  it("short trips are charged at the class minimum distance", () => {
    const short = fareFor({
      distanceKm: 40,
      cls: "SL",
      quota: "GN",
      trainType: "Exp",
      passengers: 1,
    });
    const minimum = fareFor({
      distanceKm: 200,
      cls: "SL",
      quota: "GN",
      trainType: "Exp",
      passengers: 1,
    });
    expect(short.perPassenger).toBe(minimum.perPassenger);
  });

  it("Tatkal charge is a share of base, clamped to the class minimum and maximum", () => {
    const low = fareFor({
      distanceKm: 200,
      cls: "SL",
      quota: "TQ",
      trainType: "Exp",
      passengers: 1,
    });
    const high = fareFor({
      distanceKm: 3000,
      cls: "SL",
      quota: "TQ",
      trainType: "Exp",
      passengers: 1,
    });
    expect(rupees(low.tatkal)).toBe(100);
    expect(rupees(high.tatkal)).toBe(200);
  });

  it("premium Tatkal costs one and a half times Tatkal", () => {
    const tq = fareFor({
      distanceKm: 1000,
      cls: "3A",
      quota: "TQ",
      trainType: "SF",
      passengers: 1,
    });
    const pt = fareFor({
      distanceKm: 1000,
      cls: "3A",
      quota: "PT",
      trainType: "SF",
      passengers: 1,
    });
    expect(pt.tatkal).toBe(Math.round(tq.tatkal * 1.5));
  });

  it("the total is per passenger times passengers", () => {
    const fare = fareFor({
      distanceKm: 500,
      cls: "2A",
      quota: "GN",
      trainType: "SF",
      passengers: 3,
    });
    expect(fare.total).toBe(fare.perPassenger * 3);
  });
});
