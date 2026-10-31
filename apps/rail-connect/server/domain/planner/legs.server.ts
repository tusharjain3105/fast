import type { ClassCode, QuotaCode } from "../../../configs/rail.config";
import { type TrainWithStops, trainByNumber } from "../../repo/trains.server";
import { addDays, boardingTime } from "../dates";
import { fareFor } from "../fares";
import { availability } from "../inventory.server";
import type { Leg } from "./types";

/** A leg of `train` between two of its halts, for the run that leaves its origin on `runDate`. */
export function legOf(
  train: TrainWithStops,
  fromSeq: number,
  toSeq: number,
  runDate: string,
  cls: ClassCode,
  quota: QuotaCode,
): Leg | null {
  const from = train.stops[fromSeq];
  const to = train.stops[toSeq];
  if (from === undefined || to === undefined || from.depMin === null || to.arrMin === null)
    return null;
  const boardDate = addDays(runDate, from.depDayOffset - 1);
  const departs = boardingTime(boardDate, from.depMin);
  const arrives = boardingTime(addDays(runDate, to.dayOffset - 1), to.arrMin);
  if (arrives <= departs) return null;
  const distanceKm = to.distanceKm - from.distanceKm;
  return {
    train: train.number,
    name: train.name,
    type: train.type,
    fromCode: from.station,
    toCode: to.station,
    fromSeq,
    toSeq,
    runDate,
    boardDate,
    departs,
    arrives,
    distanceKm,
    cls,
    quota,
    seats: availability({ train: train.number, date: runDate, cls, quota, fromSeq, toSeq }),
    fare: fareFor({ distanceKm, cls, quota, trainType: train.type, passengers: 1 }).perPassenger,
  };
}

/** The train with its stops, cached per call site: the planner asks for the same trains often. */
export function trainCache(): (number: string) => TrainWithStops | null {
  const cache = new Map<string, TrainWithStops | null>();
  return (number) => {
    if (!cache.has(number)) cache.set(number, trainByNumber(number));
    return cache.get(number) ?? null;
  };
}
