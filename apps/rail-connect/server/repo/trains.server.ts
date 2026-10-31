import {
  type ClassCode,
  type ClassFlags,
  coachesFor,
  type TrainType,
} from "../../configs/rail.config";
import db from "../../db";
import { normaliseCode } from "./stations.server";

export interface Stop {
  seq: number;
  station: string;
  stationName: string;
  arrMin: number | null;
  depMin: number | null;
  dayOffset: number;
  depDayOffset: number;
  distanceKm: number;
}

export interface TrainWithStops {
  number: string;
  name: string;
  type: TrainType;
  zone: string | null;
  fromCode: string;
  toCode: string;
  distanceKm: number;
  returnTrain: string | null;
  classes: ClassCode[];
  stops: Stop[];
}

export interface Departure {
  number: string;
  name: string;
  type: TrainType;
  depMin: number;
  dayOffset: number;
  toCode: string;
  toName: string;
}

interface TrainRecord {
  number: string;
  name: string;
  type: TrainType;
  zone: string | null;
  fromCode: string;
  toCode: string;
  distanceKm: number;
  returnTrain: string | null;
  classFlags: string;
}

/** The classes a train carries, in fare order, from its coach composition. */
export function classesOf(type: TrainType, classFlags: string): ClassCode[] {
  const order: ClassCode[] = ["1A", "EC", "2A", "3A", "3E", "CC", "SL", "2S"];
  const present = new Set(
    coachesFor(type, JSON.parse(classFlags) as ClassFlags).map((coach) => coach.cls),
  );
  return order.filter((cls) => present.has(cls));
}

export function trainByNumber(number: string): TrainWithStops | null {
  const record = db._db
    .query(
      `SELECT number, name, type, zone, from_code AS fromCode, to_code AS toCode,
         distance_km AS distanceKm, return_train AS returnTrain, class_flags AS classFlags
       FROM trains WHERE number = ?`,
    )
    .get(number.trim()) as TrainRecord | null;
  if (record === null) return null;
  const stops = db._db
    .query(
      `SELECT t.seq, t.station, s.name AS stationName, t.arr_min AS arrMin, t.dep_min AS depMin,
         t.day_offset AS dayOffset, t.dep_day_offset AS depDayOffset, t.distance_km AS distanceKm
       FROM train_stops t JOIN stations s ON s.code = t.station
       WHERE t.train = ? ORDER BY t.seq`,
    )
    .all(record.number) as Stop[];
  const { classFlags, ...train } = record;
  return { ...train, classes: classesOf(record.type, classFlags), stops };
}

export function departuresFrom(code: string): Departure[] {
  return db._db
    .query(
      `SELECT tr.number, tr.name, tr.type, st.dep_min AS depMin, st.day_offset AS dayOffset,
         tr.to_code AS toCode, dest.name AS toName
       FROM train_stops st
       JOIN trains tr ON tr.number = st.train
       JOIN stations dest ON dest.code = tr.to_code
       WHERE st.station = ? AND st.dep_min IS NOT NULL
       ORDER BY st.dep_min, tr.number`,
    )
    .all(normaliseCode(code)) as Departure[];
}
