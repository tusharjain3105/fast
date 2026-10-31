// One change of train: at a halt both trains share, or at a nearby station reached by road.
import type { ClassCode, QuotaCode } from "../../../configs/rail.config";
import db from "../../../db";
import { normaliseCode } from "../../repo/stations.server";
import { addDays, boardingTime, istDayOf } from "../dates";
import { legOf, trainCache } from "./legs.server";
import { type Itinerary, itinerary, type Risk } from "./types";

export interface ConnectionLimits {
  minLayover?: number;
  maxLayover?: number;
  transferKm?: number;
}

const ROAD_KMH = 15;
const ROAD_BUFFER_MIN = 30;
const TIGHT_MIN = 90;
const MAX_OPTIONS = 20;
/** Legs priced per request at most: each costs a query, and the planner is public. */
const MAX_PRICED = 80;
const MINUTE = 60_000;

interface FirstRow {
  train: string;
  fromSeq: number;
  depMin: number;
  depDay: number;
  xSeq: number;
  x: string;
  arrMin: number;
  arrDay: number;
}

interface SecondRow {
  train: string;
  ySeq: number;
  y: string;
  depMin: number;
  depDay: number;
  toSeq: number;
  arrMin: number;
  arrDay: number;
}

interface Candidate {
  first: FirstRow;
  second: SecondRow;
  firstRunDate: string;
  secondRunDate: string;
  arrives: number;
  departs: number;
  road: { km: number; minutes: number } | null;
}

/** Minutes by road between two nearby stations: the distance at 15 km/h, plus 30 to get going. */
export function roadMinutes(km: number): number {
  return Math.ceil((km / ROAD_KMH) * 60 + ROAD_BUFFER_MIN);
}

export function connectionOptions(
  fromInput: string,
  toInput: string,
  date: string,
  cls: ClassCode,
  quota: QuotaCode,
  limits: ConnectionLimits = {},
  now: number = Date.now(),
): Itinerary[] {
  const from = normaliseCode(fromInput);
  const to = normaliseCode(toInput);
  const minLayover = limits.minLayover ?? 45;
  const maxLayover = limits.maxLayover ?? 480;
  const transferKm = limits.transferKm ?? 5;

  // Every halt reachable from `from`, and every halt from which `to` is reachable.
  const firsts = db._db
    .query(
      `SELECT a.train, a.seq AS fromSeq, a.dep_min AS depMin, a.dep_day_offset AS depDay, b.seq AS xSeq, b.station AS x,
         b.arr_min AS arrMin, b.day_offset AS arrDay
       FROM train_stops a JOIN train_stops b ON b.train = a.train AND b.seq > a.seq
       WHERE a.station = ? AND a.dep_min IS NOT NULL AND b.arr_min IS NOT NULL AND b.station != ?`,
    )
    .all(from, to) as FirstRow[];
  const seconds = db._db
    .query(
      `SELECT c.train, c.seq AS ySeq, c.station AS y, c.dep_min AS depMin, c.dep_day_offset AS depDay, d.seq AS toSeq,
         d.arr_min AS arrMin, d.day_offset AS arrDay
       FROM train_stops c JOIN train_stops d ON d.train = c.train AND d.seq > c.seq
       WHERE d.station = ? AND c.dep_min IS NOT NULL AND d.arr_min IS NOT NULL AND c.station != ?`,
    )
    .all(to, from) as SecondRow[];
  const byStation = new Map<string, SecondRow[]>();
  for (const row of seconds) {
    const list = byStation.get(row.y);
    if (list === undefined) byStation.set(row.y, [row]);
    else list.push(row);
  }

  const near = new Map<string, { b: string; km: number }[]>();
  const neighboursOf = (code: string): { b: string; km: number }[] => {
    if (!near.has(code)) {
      near.set(
        code,
        db._db
          .query("SELECT b, km FROM station_neighbours WHERE a = ? AND km <= ?")
          .all(code, transferKm) as {
          b: string;
          km: number;
        }[],
      );
    }
    return near.get(code) ?? [];
  };

  const candidates: Candidate[] = [];
  for (const first of firsts) {
    const firstRunDate = addDays(date, 1 - first.depDay);
    // A train that has already left cannot start the journey.
    if (boardingTime(date, first.depMin) <= now) continue;
    const arrives1 = boardingTime(addDays(firstRunDate, first.arrDay - 1), first.arrMin);
    const changes = [{ y: first.x, road: null as { km: number; minutes: number } | null }].concat(
      neighboursOf(first.x).map((pair) => ({
        y: pair.b,
        road: { km: pair.km, minutes: roadMinutes(pair.km) },
      })),
    );
    // The second train boards the same day as the first arrives, or the next.
    const arrivalDay = istDayOf(arrives1);
    const boardDates = [arrivalDay, addDays(arrivalDay, 1)];
    for (const change of changes) {
      const ready = arrives1 + (change.road?.minutes ?? 0) * MINUTE;
      for (const second of byStation.get(change.y) ?? []) {
        if (second.train === first.train) continue;
        for (const boardDate of boardDates) {
          const departs2 = boardingTime(boardDate, second.depMin);
          const layover = (departs2 - ready) / MINUTE;
          if (layover < minLayover || layover > maxLayover) continue;
          const secondRunDate = addDays(boardDate, 1 - second.depDay);
          candidates.push({
            first,
            second,
            firstRunDate,
            secondRunDate,
            arrives: boardingTime(addDays(secondRunDate, second.arrDay - 1), second.arrMin),
            departs: departs2,
            road: change.road,
          });
        }
      }
    }
  }

  // Seats and fares cost a query each, so only the earliest arrivals are priced.
  candidates.sort((a, b) => a.arrives - b.arrives || a.departs - b.departs);
  const train = trainCache();
  const options: Itinerary[] = [];
  const seen = new Set<string>();
  let priced = 0;
  for (const candidate of candidates) {
    if (options.length >= MAX_OPTIONS || priced >= MAX_PRICED) break;
    const key = `${candidate.first.train}+${candidate.second.train}@${candidate.first.x}/${candidate.second.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    priced++;
    const firstTrain = train(candidate.first.train);
    const secondTrain = train(candidate.second.train);
    if (firstTrain === null || secondTrain === null) continue;
    const firstLeg = legOf(
      firstTrain,
      candidate.first.fromSeq,
      candidate.first.xSeq,
      candidate.firstRunDate,
      cls,
      quota,
    );
    const secondLeg = legOf(
      secondTrain,
      candidate.second.ySeq,
      candidate.second.toSeq,
      candidate.secondRunDate,
      cls,
      quota,
    );
    if (firstLeg === null || secondLeg === null) continue;
    if (firstLeg.seats.kind === "REGRET" || secondLeg.seats.kind === "REGRET") continue;

    const layover =
      (secondLeg.departs - firstLeg.arrives) / MINUTE - (candidate.road?.minutes ?? 0);
    const risks: Risk[] = [];
    if (layover < TIGHT_MIN) risks.push("tight-connection");
    if (istDayOf(firstLeg.arrives) !== istDayOf(secondLeg.departs)) risks.push("overnight-wait");
    if (candidate.road !== null) risks.push("road-transfer");
    const transfer =
      candidate.road === null
        ? undefined
        : {
            fromCode: firstLeg.toCode,
            toCode: secondLeg.fromCode,
            km: candidate.road.km,
            minutes: candidate.road.minutes,
          };
    options.push(
      itinerary(candidate.road === null ? "connection" : "transfer", [firstLeg, secondLeg], {
        risks,
        transfer,
      }),
    );
  }
  return options
    .sort((a, b) => a.arrives - b.arrives || a.durationMin - b.durationMin)
    .slice(0, MAX_OPTIONS);
}
