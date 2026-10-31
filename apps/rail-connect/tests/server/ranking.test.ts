import { describe, expect, it } from "bun:test";

import { rulesPlanner } from "../../server/adapters/ai/rules";
import type { Availability } from "../../server/domain/inventory.server";
import { type Itinerary, itinerary, type Leg } from "../../server/domain/planner/types";

const HOUR = 3_600_000;
const T0 = Date.parse("2027-11-10T06:00:00+05:30");

function leg(
  train: string,
  from: string,
  to: string,
  departs: number,
  arrives: number,
  fare: number,
  seats: Availability = { kind: "AVAILABLE", count: 20 },
): Leg {
  return {
    train,
    name: `Train ${train}`,
    type: "Exp",
    fromCode: from,
    toCode: to,
    fromSeq: 0,
    toSeq: 1,
    runDate: "2027-11-10",
    boardDate: "2027-11-10",
    departs,
    arrives,
    distanceKm: 300,
    cls: "SL",
    quota: "GN",
    seats,
    fare,
  };
}

const fast = itinerary("connection", [
  leg("1", "PA", "PB", T0, T0 + 2 * HOUR, 50_000),
  leg("2", "PB", "PC", T0 + 3 * HOUR, T0 + 5 * HOUR, 50_000),
]);
const cheap = itinerary("connection", [
  leg("3", "PA", "PB", T0, T0 + 4 * HOUR, 20_000),
  leg("4", "PB", "PC", T0 + 5 * HOUR, T0 + 9 * HOUR, 20_000),
]);
const waitlisted = itinerary("connection", [
  leg("5", "PA", "PB", T0, T0 + HOUR, 10_000),
  leg("6", "PB", "PC", T0 + 2 * HOUR, T0 + 3 * HOUR, 10_000, { kind: "WL", position: 12 }),
]);

const order = (list: Itinerary[], prefer: "fastest" | "cheapest" | "fewest-changes"): string[] =>
  rulesPlanner.rank(list, { prefer }).map((ranked) => ranked.id);

describe("rules planner: rank()", () => {
  it("cheapest first when asked for the cheapest", () => {
    expect(order([fast, cheap], "cheapest")).toEqual([cheap.id, fast.id]);
  });

  it("fastest first when asked for the fastest", () => {
    expect(order([cheap, fast], "fastest")).toEqual([fast.id, cheap.id]);
  });

  it("a waitlisted leg ranks below every confirmed option, however fast", () => {
    expect(order([waitlisted, fast, cheap], "fastest").at(-1)).toBe(waitlisted.id);
  });

  it("gives a reason for each", () => {
    expect(
      rulesPlanner
        .rank([fast, cheap], { prefer: "fastest" })
        .every((ranked) => ranked.reason.length > 0),
    ).toBe(true);
  });
});

describe("rules planner: explain()", () => {
  it("names the change station and the wait", () => {
    expect(rulesPlanner.explain(fast)).toContain("PB");
    expect(rulesPlanner.explain(fast)).toContain("1h");
  });

  it("says when a leg is waitlisted", () => {
    expect(rulesPlanner.explain(waitlisted)).toMatch(/waitlist/i);
  });
});

describe("rules planner: RAC is never presented as a sure seat", () => {
  it("an option whose leg is RAC says so in its reason", () => {
    const rac = itinerary("connection", [
      leg("7", "PA", "PB", T0, T0 + HOUR, 10_000),
      leg("8", "PB", "PC", T0 + 2 * HOUR, T0 + 3 * HOUR, 10_000, { kind: "RAC", position: 2 }),
    ]);
    const [first] = rulesPlanner.rank([rac], { prefer: "fastest" });
    expect(first?.reason).toMatch(/RAC/);
  });
});
