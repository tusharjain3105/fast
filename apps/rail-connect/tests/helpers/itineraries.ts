import type { Availability } from "../../server/domain/inventory.server";
import { type Itinerary, itinerary, type Leg } from "../../server/domain/planner/types";

const HOUR = 3_600_000;
const T0 = Date.parse("2027-11-10T06:00:00+05:30");

export function leg(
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

/** Fastest of the three, all seats available. */
export const fast: Itinerary = itinerary("connection", [
  leg("1", "PA", "PB", T0, T0 + 2 * HOUR, 50_000),
  leg("2", "PB", "PC", T0 + 3 * HOUR, T0 + 5 * HOUR, 50_000),
]);
/** Slower and cheaper. */
export const cheap: Itinerary = itinerary("connection", [
  leg("3", "PA", "PB", T0, T0 + 4 * HOUR, 20_000),
  leg("4", "PB", "PC", T0 + 5 * HOUR, T0 + 9 * HOUR, 20_000),
]);
/** Cheapest and fastest on paper, but one leg is waitlisted. */
export const waitlisted: Itinerary = itinerary("connection", [
  leg("5", "PA", "PB", T0, T0 + HOUR, 10_000),
  leg("6", "PB", "PC", T0 + 2 * HOUR, T0 + 3 * HOUR, 10_000, { kind: "WL", position: 12 }),
]);
