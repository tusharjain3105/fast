// The same train, split at a halt: when no berth is free from A to C, one berth may be free from
// A to B and another from B to C. Two tickets, one change of seat, no change of train.
import type { ClassCode, QuotaCode } from "../../../configs/rail.config";
import { addDays } from "../dates";
import { trainsBetween } from "../search.server";
import { legOf, trainCache } from "./legs.server";
import { type Itinerary, itinerary, type Leg } from "./types";

function seatsLeft(leg: Leg): number {
  return leg.seats.kind === "AVAILABLE" ? leg.seats.count : 0;
}

export function splitOptions(
  from: string,
  to: string,
  date: string,
  cls: ClassCode,
  quota: QuotaCode,
  now: number = Date.now(),
): Itinerary[] {
  const train = trainCache();
  const options: Itinerary[] = [];
  for (const direct of trainsBetween(from, to, date)) {
    if (!direct.classes.includes(cls)) continue;
    const found = train(direct.number);
    if (found === null) continue;
    const runDate = addDays(date, 1 - direct.dep.day);
    const through = legOf(found, direct.fromSeq, direct.toSeq, runDate, cls, quota);
    if (through === null || through.seats.kind === "AVAILABLE" || through.departs <= now) continue;

    // Of every halt where both legs have seats, the one with the most seats on its tighter leg;
    // a second leg that is only RAC is a fallback, flagged.
    let best: { legs: [Leg, Leg]; score: number } | null = null;
    for (let at = direct.fromSeq + 1; at < direct.toSeq; at++) {
      const first = legOf(found, direct.fromSeq, at, runDate, cls, quota);
      const second = legOf(found, at, direct.toSeq, runDate, cls, quota);
      if (first === null || second === null || first.seats.kind !== "AVAILABLE") continue;
      const score =
        second.seats.kind === "AVAILABLE"
          ? Math.min(seatsLeft(first), seatsLeft(second))
          : second.seats.kind === "RAC"
            ? 0
            : -1;
      if (score < 0 || (best !== null && best.score >= score)) continue;
      best = { legs: [first, second], score };
    }
    if (best !== null) options.push(itinerary("split", best.legs));
  }
  return options;
}
