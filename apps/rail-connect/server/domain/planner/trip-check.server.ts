// Everything about a trip that can be checked before any seat is held, so a bad leg can never
// leave an earlier leg held.
import type { QuotaCode } from "../../../configs/rail.config";
import db from "../../../db";
import { addDays, boardingTime, parseDay } from "../dates";
import { type TrainOption, trainsBetween } from "../search.server";
import type { TripLegRef } from "./trip-link";

export interface CheckedLeg {
  ref: TripLegRef;
  option: TrainOption;
  departs: number;
  arrives: number;
}

export type TripCheck = { ok: true; legs: CheckedLeg[] } | { ok: false; reason: string };

const TRANSFER_KM = 5;

function nearby(a: string, b: string): boolean {
  if (a === b) return true;
  return (
    db._db
      .query("SELECT 1 FROM station_neighbours WHERE a = ? AND b = ? AND km <= ?")
      .get(a, b, TRANSFER_KM) !== null
  );
}

export function checkTrip(refs: readonly TripLegRef[], quota: QuotaCode, now: number): TripCheck {
  // Tatkal opens per train and caps passengers; a trip across trains is general quota only.
  if (quota !== "GN") return { ok: false, reason: "Trips are booked on the general quota." };
  const legs: CheckedLeg[] = [];
  for (const ref of refs) {
    if (parseDay(ref.date) === null) return { ok: false, reason: `${ref.date} is not a date.` };
    const option = trainsBetween(ref.from, ref.to, ref.date).find((o) => o.number === ref.train);
    if (option === undefined)
      return {
        ok: false,
        reason: `Train ${ref.train} does not run from ${ref.from} to ${ref.to} that day.`,
      };
    const runDate = addDays(ref.date, 1 - option.dep.day);
    const departs = boardingTime(ref.date, option.dep.min);
    const arrives = boardingTime(addDays(runDate, option.arr.day - 1), option.arr.min);
    if (departs <= now)
      return { ok: false, reason: `Train ${ref.train} has already left ${ref.from}.` };
    legs.push({ ref, option, departs, arrives });
  }
  for (let index = 1; index < legs.length; index++) {
    const previous = legs[index - 1];
    const next = legs[index];
    if (previous === undefined || next === undefined) continue;
    if (!nearby(previous.ref.to, next.ref.from))
      return { ok: false, reason: "These legs do not meet." };
    if (next.departs <= previous.arrives)
      return { ok: false, reason: "A leg leaves before the one before it arrives." };
  }
  return { ok: true, legs };
}
