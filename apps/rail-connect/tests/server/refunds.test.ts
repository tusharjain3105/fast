import { describe, expect, it } from "bun:test";

import { refundFor } from "../../server/domain/refunds";

const HOUR = 3_600_000;
const departsAt = Date.parse("2026-12-10T16:00:00+05:30");
const at = (hoursBefore: number): number => departsAt - hoursBefore * HOUR;
const base = {
  cls: "3A" as const,
  quota: "GN" as const,
  farePaid: 224_500,
  departsAt,
  charted: false,
};

describe("refundFor(): confirmed", () => {
  it("more than 48 hours before: the flat class charge plus 5% GST on AC", () => {
    expect(refundFor({ ...base, status: "CNF", now: at(72) })).toEqual({
      refund: 224_500 - 18_900,
      charge: 18_900,
      reason: "Cancelled more than 48 hours before departure",
    });
  });

  it("no GST on the flat charge for a non-AC class", () => {
    expect(
      refundFor({ ...base, cls: "SL", farePaid: 71_500, status: "CNF", now: at(72) }).charge,
    ).toBe(12_000);
  });

  it("48 to 12 hours before: 25% of the fare", () => {
    expect(refundFor({ ...base, status: "CNF", now: at(24) }).charge).toBe(56_125);
  });

  it("the 25% band never charges less than the flat charge", () => {
    expect(
      refundFor({ ...base, cls: "SL", farePaid: 20_000, status: "CNF", now: at(24) }).charge,
    ).toBe(12_000);
  });

  it("12 to 4 hours before: 50% of the fare", () => {
    expect(refundFor({ ...base, status: "CNF", now: at(6) }).charge).toBe(112_250);
  });

  it("after charting: nothing back", () => {
    expect(refundFor({ ...base, status: "CNF", now: at(3), charted: true })).toEqual({
      refund: 0,
      charge: 224_500,
      reason: "No refund on a confirmed ticket after the chart is prepared",
    });
  });

  it("confirmed Tatkal: nothing back", () => {
    expect(refundFor({ ...base, quota: "TQ", status: "CNF", now: at(72) }).refund).toBe(0);
  });
});

describe("refundFor(): RAC and waitlisted", () => {
  it("up to 30 minutes before departure: the fare less 60 rupees clerkage", () => {
    expect(refundFor({ ...base, status: "WL", now: at(2), charted: true })).toEqual({
      refund: 224_500 - 6_000,
      charge: 6_000,
      reason: "RAC or waitlisted, cancelled before departure",
    });
    expect(refundFor({ ...base, status: "RAC", now: at(0.6) }).refund).toBe(218_500);
  });

  it("inside 30 minutes of departure: nothing back", () => {
    expect(refundFor({ ...base, status: "RAC", now: at(0.25) }).refund).toBe(0);
  });

  it("never more than was paid, never negative", () => {
    expect(refundFor({ ...base, farePaid: 3_000, status: "WL", now: at(48) }).refund).toBe(0);
  });
});
