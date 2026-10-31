import type { ClassCode, QuotaCode, TrainType } from "../../configs/rail.config";
import db from "../../db";
import { normaliseCode } from "../repo/stations.server";
import { classesOf } from "../repo/trains.server";
import { addDays, boardingTime, parseDay } from "./dates";
import { fareFor } from "./fares";
import { type Availability, availability } from "./inventory.server";

export interface TrainOption {
  number: string;
  name: string;
  type: TrainType;
  fromSeq: number;
  toSeq: number;
  dep: { min: number; day: number };
  arr: { min: number; day: number };
  durationMin: number;
  distanceKm: number;
  classes: ClassCode[];
}

interface PairRow {
  number: string;
  name: string;
  type: TrainType;
  classFlags: string;
  runsOn: number;
  fromSeq: number;
  toSeq: number;
  depMin: number;
  depDay: number;
  arrMin: number;
  arrDay: number;
  fromKm: number;
  toKm: number;
}

/** Bit for the weekday the train left its origin: Monday is bit 0. */
function runsOnBit(originDate: string): number {
  const time = parseDay(originDate) ?? 0;
  return 1 << ((new Date(time).getUTCDay() + 6) % 7);
}

/** Direct trains that stop at `from` and later at `to`, departing `from` on `date`. */
export function trainsBetween(from: string, to: string, date: string): TrainOption[] {
  const fromCode = normaliseCode(from);
  const toCode = normaliseCode(to);
  if (fromCode === toCode) return [];
  const rows = db._db
    .query(
      `SELECT tr.number, tr.name, tr.type, tr.class_flags AS classFlags, tr.runs_on AS runsOn,
         a.seq AS fromSeq, b.seq AS toSeq, a.dep_min AS depMin, a.dep_day_offset AS depDay,
         b.arr_min AS arrMin, b.day_offset AS arrDay, a.distance_km AS fromKm, b.distance_km AS toKm
       FROM train_stops a
       JOIN train_stops b ON b.train = a.train AND b.seq > a.seq
       JOIN trains tr ON tr.number = a.train
       WHERE a.station = ? AND b.station = ? AND a.dep_min IS NOT NULL AND b.arr_min IS NOT NULL`,
    )
    .all(fromCode, toCode) as PairRow[];

  const options: TrainOption[] = [];
  for (const row of rows) {
    const originDate = addDays(date, 1 - row.depDay);
    if ((row.runsOn & runsOnBit(originDate)) === 0) continue;
    const durationMin = row.arrDay * 1440 + row.arrMin - (row.depDay * 1440 + row.depMin);
    // A handful of 2016 rows run backwards in time; such a pair cannot be offered.
    if (durationMin <= 0) continue;
    options.push({
      number: row.number,
      name: row.name,
      type: row.type,
      fromSeq: row.fromSeq,
      toSeq: row.toSeq,
      dep: { min: row.depMin, day: row.depDay },
      arr: { min: row.arrMin, day: row.arrDay },
      durationMin,
      distanceKm: row.toKm - row.fromKm,
      classes: classesOf(row.type, row.classFlags),
    });
  }
  return options.sort((a, b) => a.dep.min - b.dep.min || a.number.localeCompare(b.number));
}

export interface ClassSeats {
  cls: ClassCode;
  status: Availability;
  /** Per passenger, paise. */
  fare: number;
}

export interface BookableOption extends TrainOption {
  /** The day the train leaves its origin: the run a booking goes to. */
  runDate: string;
  seats: ClassSeats[];
}

/** Direct trains with live availability and the fare per class, for one quota. */
export function searchWithSeats(
  from: string,
  to: string,
  date: string,
  quota: QuotaCode,
  now: number = Date.now(),
): BookableOption[] {
  // A train that has already left the boarding station cannot be booked from it.
  const upcoming = trainsBetween(from, to, date).filter(
    (option) => boardingTime(date, option.dep.min) > now,
  );
  return upcoming.map((option) => {
    const runDate = addDays(date, 1 - option.dep.day);
    return {
      ...option,
      runDate,
      seats: option.classes.map((cls) => ({
        cls,
        status: availability({
          train: option.number,
          date: runDate,
          cls,
          quota,
          fromSeq: option.fromSeq,
          toSeq: option.toSeq,
        }),
        fare: fareFor({
          distanceKm: option.distanceKm,
          cls,
          quota,
          trainType: option.type,
          passengers: 1,
        }).perPassenger,
      })),
    };
  });
}
