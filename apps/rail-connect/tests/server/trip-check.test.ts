import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { checkTrip } from "../../server/domain/planner/trip-check.server";

const NOW = Date.parse("2027-01-01T00:00:00+05:30");

describe("checkTrip(): everything is checked before any seat is held", () => {
  it("a leg with a date that is not a date is refused", () => {
    const result = checkTrip(
      [
        { train: "12951", date: "2027-02-01", from: "BCT", to: "BRC" },
        { train: "12951", date: "2026-13-45", from: "BRC", to: "NDLS" },
      ],
      "GN",
      NOW,
    );
    expect(result.ok).toBe(false);
  });

  it("legs that do not meet are refused", () => {
    const result = checkTrip(
      [
        { train: "12951", date: "2027-02-01", from: "BCT", to: "ST" },
        { train: "12951", date: "2027-02-01", from: "BRC", to: "NDLS" },
      ],
      "GN",
      NOW,
    );
    expect(result.ok).toBe(false);
  });

  it("a second leg that leaves before the first arrives is refused", () => {
    const result = checkTrip(
      [
        { train: "12951", date: "2027-02-02", from: "BCT", to: "BRC" },
        { train: "12951", date: "2027-02-01", from: "BRC", to: "NDLS" },
      ],
      "GN",
      NOW,
    );
    expect(result.ok).toBe(false);
  });

  it("Tatkal is not offered for trips", () => {
    const result = checkTrip(
      [
        { train: "12951", date: "2027-02-01", from: "BCT", to: "BRC" },
        { train: "12951", date: "2027-02-01", from: "BRC", to: "NDLS" },
      ],
      "TQ",
      NOW,
    );
    expect(result.ok).toBe(false);
  });

  it("a real split passes, with each leg resolved", () => {
    const result = checkTrip(
      [
        { train: "12951", date: "2027-02-01", from: "BCT", to: "BRC" },
        { train: "12951", date: "2027-02-01", from: "BRC", to: "NDLS" },
      ],
      "GN",
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.legs.map((leg) => leg.option.number)).toEqual(["12951", "12951"]);
  });
});

describe("planner: trains that already left are not offered", () => {
  it("split and connection options leave out departed legs", async () => {
    const { splitOptions } = await import("../../server/domain/planner/split.server");
    const { connectionOptions } = await import("../../server/domain/planner/connections.server");
    const late = Date.parse("2027-02-01T23:00:00+05:30");
    expect(splitOptions("BCT", "NDLS", "2027-02-01", "3A", "GN", late)).toEqual([]);
    expect(
      connectionOptions("BCT", "NDLS", "2027-02-01", "3A", "GN", {}, late).every(
        (o) => o.departs > late,
      ),
    ).toBe(true);
  });
});
