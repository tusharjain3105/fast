// Seat inventory: every sellable place of a run, sold per segment (see segments.ts).
//
// A run is materialised on its first booking; until then availability answers from the
// train's planned composition without writing anything. Allocation is synchronous and runs
// inside the caller's transaction (a booking flow's db.write), so two bookings can never
// read the same free berth.
import type { Database } from "bun:sqlite";

import {
  type ClassCode,
  type ClassFlags,
  type Coach,
  coachesFor,
  type QuotaCode,
  railConfig,
  type TrainType,
} from "../../configs/rail.config";
import db from "../../db";
import { emptyMask, isFree, occupy, release } from "./segments";

export type BerthType = "LB" | "MB" | "UB" | "SL" | "SU" | "WS" | "MS" | "AS";
export type BerthPref = BerthType | "any";

export interface RunRow {
  id: number;
  train: string;
  date: string;
  status: string;
  segments: number;
  departsAt: number;
  chartsAt: number;
}

export type Availability =
  | { kind: "AVAILABLE"; count: number }
  | { kind: "RAC"; position: number }
  | { kind: "WL"; position: number }
  | { kind: "REGRET" };

export type Allocation =
  | { kind: "CNF"; coach: string; berthNo: number; berthType: BerthType }
  | { kind: "RAC"; coach: string; berthNo: number; half: 1 | 2; position: number }
  | { kind: "WL"; position: number }
  | { kind: "REGRET" };

export interface AllocationRequest {
  runId: number;
  cls: ClassCode;
  quota: QuotaCode;
  fromSeq: number;
  toSeq: number;
  /** Who holds what is allocated: released together on expiry or cancellation. */
  holder: string;
  passengers: { berthPref: string }[];
}

interface PlannedPlace {
  coach: string;
  berthNo: number;
  half: 0 | 1 | 2;
  cls: ClassCode;
  berthType: BerthType;
  quota: QuotaCode | "RAC";
}

const LAYOUTS: Record<ClassCode, readonly BerthType[]> = {
  SL: ["LB", "MB", "UB", "LB", "MB", "UB", "SL", "SU"],
  "3A": ["LB", "MB", "UB", "LB", "MB", "UB", "SL", "SU"],
  "3E": ["LB", "MB", "UB", "LB", "MB", "UB", "SL", "SU"],
  "2A": ["LB", "UB", "LB", "UB", "SL", "SU"],
  "1A": ["LB", "UB"],
  CC: ["WS", "MS", "AS", "AS", "WS"],
  EC: ["WS", "AS", "AS", "WS"],
  "2S": ["WS", "MS", "AS", "AS", "MS", "WS"],
};

/** Every place of a composition, with RAC side lowers and the quota split decided. */
export function planPlaces(coaches: readonly Coach[]): PlannedPlace[] {
  const places: PlannedPlace[] = [];
  const byClass = new Map<ClassCode, PlannedPlace[]>();
  for (const coach of coaches) {
    const layout = LAYOUTS[coach.cls];
    let racLeft = railConfig.classes[coach.cls].racSideLowers;
    for (let berthNo = 1; berthNo <= coach.berths; berthNo++) {
      const berthType = layout[(berthNo - 1) % layout.length] ?? "LB";
      if (berthType === "SL" && racLeft > 0) {
        racLeft--;
        places.push({
          coach: coach.code,
          berthNo,
          half: 1,
          cls: coach.cls,
          berthType,
          quota: "RAC",
        });
        places.push({
          coach: coach.code,
          berthNo,
          half: 2,
          cls: coach.cls,
          berthType,
          quota: "RAC",
        });
        continue;
      }
      const place: PlannedPlace = {
        coach: coach.code,
        berthNo,
        half: 0,
        cls: coach.cls,
        berthType,
        quota: "GN",
      };
      places.push(place);
      byClass.set(coach.cls, [...(byClass.get(coach.cls) ?? []), place]);
    }
  }
  // Senior citizens and ladies get lower berths first; Tatkal comes from the end of the train.
  for (const list of byClass.values()) {
    const share = (quota: QuotaCode): number =>
      Math.floor(list.length * railConfig.quotaSplit[quota]);
    const lowers = list.filter((place) => place.berthType === "LB" || place.berthType === "WS");
    for (const quota of ["SS", "LD"] as const) {
      for (const place of lowers.filter((p) => p.quota === "GN").slice(0, share(quota)))
        place.quota = quota;
    }
    const fromEnd = [...list].reverse();
    for (const quota of ["TQ", "PT"] as const) {
      for (const place of fromEnd.filter((p) => p.quota === "GN").slice(0, share(quota)))
        place.quota = quota;
    }
  }
  return places;
}

interface TrainShape {
  type: TrainType;
  classFlags: string;
  stops: number;
  depMin: number;
}

function trainShape(train: string): TrainShape | null {
  return db._db
    .query(
      `SELECT t.type, t.class_flags AS classFlags,
         (SELECT count(*) FROM train_stops s WHERE s.train = t.number) AS stops,
         (SELECT dep_min FROM train_stops s WHERE s.train = t.number AND s.seq = 0) AS depMin
       FROM trains t WHERE t.number = ?`,
    )
    .get(train) as TrainShape | null;
}

function plannedComposition(shape: TrainShape): Coach[] {
  return coachesFor(shape.type, JSON.parse(shape.classFlags) as ClassFlags);
}

// A train's planned places depend only on its composition, which the timetable import fixes.
const plannedCache = new Map<string, PlannedPlace[]>();

function plannedPlaces(train: string, shape: TrainShape): PlannedPlace[] {
  const cached = plannedCache.get(train);
  if (cached !== undefined) return cached;
  const places = planPlaces(plannedComposition(shape));
  plannedCache.set(train, places);
  return places;
}

const RUN_COLUMNS =
  "id, train, date, status, segments, departs_at AS departsAt, charts_at AS chartsAt";

/** The run that leaves its origin on `date`, or null before its first booking. */
export function findRun(train: string, date: string, database: Database = db._db): RunRow | null {
  return database
    .query(`SELECT ${RUN_COLUMNS} FROM runs WHERE train = ? AND date = ?`)
    .get(train, date) as RunRow | null;
}

export function runById(id: number, database: Database = db._db): RunRow | null {
  return database.query(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`).get(id) as RunRow | null;
}

/**
 * The run of `train` leaving its origin on `date` (YYYY-MM-DD, IST), creating it and its
 * places on first use. `coaches` overrides the planned composition (operators, tests).
 */
export function ensureRun(
  tx: Database,
  train: string,
  date: string,
  options: { coaches?: readonly Coach[] } = {},
): RunRow {
  const existing = findRun(train, date, tx);
  if (existing !== null) return existing;
  const shape = trainShape(train);
  if (shape === null) throw new Error(`ensureRun: no train ${train}`);
  const hours = String(Math.floor(shape.depMin / 60)).padStart(2, "0");
  const minutes = String(shape.depMin % 60).padStart(2, "0");
  const departsAt = Date.parse(`${date}T${hours}:${minutes}:00+05:30`);
  const chartsAt = departsAt - railConfig.chartingHoursBefore * 3_600_000;
  const segments = shape.stops - 1;
  const { id } = tx
    .query(
      `INSERT INTO runs (train, date, segments, departs_at, charts_at) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    )
    .get(train, date, segments, departsAt, chartsAt) as { id: number };
  const insert = tx.prepare(
    `INSERT INTO berths (run, coach, berth_no, half, cls, berth_type, quota, occupied) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const empty = emptyMask(segments);
  for (const place of planPlaces(options.coaches ?? plannedComposition(shape))) {
    insert.run(
      id,
      place.coach,
      place.berthNo,
      place.half,
      place.cls,
      place.berthType,
      place.quota,
      empty,
    );
  }
  return findRun(train, date, tx) as RunRow;
}

interface PlaceRow {
  coach: string;
  berthNo: number;
  half: number;
  berthType: BerthType;
  occupied: Uint8Array;
}

function places(tx: Database, runId: number, cls: ClassCode, quota: QuotaCode | "RAC"): PlaceRow[] {
  return tx
    .query(
      `SELECT coach, berth_no AS berthNo, half, berth_type AS berthType, occupied FROM berths
       WHERE run = ? AND cls = ? AND quota = ? ORDER BY coach, berth_no, half`,
    )
    .all(runId, cls, quota) as PlaceRow[];
}

function queued(
  tx: Database,
  runId: number,
  cls: ClassCode,
  quota: QuotaCode,
  kind: "RAC" | "WL",
): number {
  const { n } = tx
    .query(
      "SELECT count(*) AS n FROM allocations WHERE run = ? AND cls = ? AND quota = ? AND kind = ?",
    )
    .get(runId, cls, quota, kind) as { n: number };
  return n;
}

// RAC is offered on the general quota only, as Indian Railways does.
function racFor(quota: QuotaCode): boolean {
  return quota === "GN";
}

export function availability(query: {
  train: string;
  date: string;
  cls: ClassCode;
  quota: QuotaCode;
  fromSeq: number;
  toSeq: number;
}): Availability {
  const { cls, quota, fromSeq, toSeq } = query;
  const run = findRun(query.train, query.date);
  if (run === null) {
    const shape = trainShape(query.train);
    if (shape === null) return { kind: "REGRET" };
    const planned = plannedPlaces(query.train, shape).filter((place) => place.cls === cls);
    if (planned.length === 0) return { kind: "REGRET" };
    const count = planned.filter((place) => place.quota === quota).length;
    if (count > 0) return { kind: "AVAILABLE", count };
    return racFor(quota) && planned.some((p) => p.quota === "RAC")
      ? { kind: "RAC", position: 1 }
      : { kind: "WL", position: 1 };
  }
  const tx = db._db;
  const all = tx
    .query("SELECT count(*) AS n FROM berths WHERE run = ? AND cls = ?")
    .get(run.id, cls) as { n: number };
  if (all.n === 0) return { kind: "REGRET" };
  const free = places(tx, run.id, cls, quota).filter((p) =>
    isFree(p.occupied, fromSeq, toSeq),
  ).length;
  if (free > 0) return { kind: "AVAILABLE", count: free };
  if (
    racFor(quota) &&
    places(tx, run.id, cls, "RAC").some((p) => isFree(p.occupied, fromSeq, toSeq))
  ) {
    return { kind: "RAC", position: queued(tx, run.id, cls, quota, "RAC") + 1 };
  }
  const position = queued(tx, run.id, cls, quota, "WL") + 1;
  return position > railConfig.classes[cls].maxWaitlist
    ? { kind: "REGRET" }
    : { kind: "WL", position };
}

/** Picks places for a group: one coach that fits everyone if any, preferences first. */
function choose(free: PlaceRow[], passengers: { berthPref: string }[]): (PlaceRow | undefined)[] {
  const byCoach = new Map<string, PlaceRow[]>();
  for (const place of free) byCoach.set(place.coach, [...(byCoach.get(place.coach) ?? []), place]);
  const fits = [...byCoach.values()].find((list) => list.length >= passengers.length);
  const pool = [...(fits ?? free)];
  const chosen: (PlaceRow | undefined)[] = passengers.map(() => undefined);
  passengers.forEach((passenger, index) => {
    if (passenger.berthPref === "any") return;
    const at = pool.findIndex((place) => place.berthType === passenger.berthPref);
    if (at >= 0) chosen[index] = pool.splice(at, 1)[0];
  });
  return chosen.map((place) => place ?? pool.shift());
}

export function allocate(tx: Database, request: AllocationRequest): Allocation[] {
  const { runId, cls, quota, fromSeq, toSeq, holder } = request;
  const save = tx.prepare(
    `INSERT INTO allocations (run, holder, kind, cls, quota, coach, berth_no, half, from_seq, to_seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const mark = tx.prepare(
    "UPDATE berths SET occupied = ? WHERE run = ? AND coach = ? AND berth_no = ? AND half = ?",
  );
  const take = (place: PlaceRow): void => {
    mark.run(occupy(place.occupied, fromSeq, toSeq), runId, place.coach, place.berthNo, place.half);
  };

  const free = places(tx, runId, cls, quota).filter((p) => isFree(p.occupied, fromSeq, toSeq));
  const chosen = choose(free, request.passengers);
  const halves = racFor(quota)
    ? places(tx, runId, cls, "RAC").filter((p) => isFree(p.occupied, fromSeq, toSeq))
    : [];

  return chosen.map((place): Allocation => {
    if (place !== undefined) {
      take(place);
      save.run(runId, holder, "CNF", cls, quota, place.coach, place.berthNo, 0, fromSeq, toSeq);
      return {
        kind: "CNF",
        coach: place.coach,
        berthNo: place.berthNo,
        berthType: place.berthType,
      };
    }
    const half = halves.shift();
    if (half !== undefined) {
      const position = queued(tx, runId, cls, quota, "RAC") + 1;
      take(half);
      save.run(
        runId,
        holder,
        "RAC",
        cls,
        quota,
        half.coach,
        half.berthNo,
        half.half,
        fromSeq,
        toSeq,
      );
      return {
        kind: "RAC",
        coach: half.coach,
        berthNo: half.berthNo,
        half: half.half === 1 ? 1 : 2,
        position,
      };
    }
    const position = queued(tx, runId, cls, quota, "WL") + 1;
    if (position > railConfig.classes[cls].maxWaitlist) return { kind: "REGRET" };
    save.run(runId, holder, "WL", cls, quota, null, null, null, fromSeq, toSeq);
    return { kind: "WL", position };
  });
}

/** Frees everything a holder was given, on whichever run. */
export function releaseAll(tx: Database, holder: string): void {
  const runs = tx.query("SELECT DISTINCT run FROM allocations WHERE holder = ?").all(holder) as {
    run: number;
  }[];
  for (const { run } of runs) releaseHolder(tx, run, holder);
}

/** Frees everything a holder was given on a run: places, RAC halves and waitlist slots. */
export function releaseHolder(tx: Database, runId: number, holder: string): void {
  const held = tx
    .query(
      "SELECT coach, berth_no AS berthNo, half, from_seq AS fromSeq, to_seq AS toSeq FROM allocations WHERE run = ? AND holder = ? AND coach IS NOT NULL",
    )
    .all(runId, holder) as {
    coach: string;
    berthNo: number;
    half: number;
    fromSeq: number;
    toSeq: number;
  }[];
  for (const place of held) {
    const row = tx
      .query(
        "SELECT occupied FROM berths WHERE run = ? AND coach = ? AND berth_no = ? AND half = ?",
      )
      .get(runId, place.coach, place.berthNo, place.half) as { occupied: Uint8Array } | null;
    if (row === null) continue;
    tx.run(
      "UPDATE berths SET occupied = ? WHERE run = ? AND coach = ? AND berth_no = ? AND half = ?",
      [
        release(row.occupied, place.fromSeq, place.toSeq),
        runId,
        place.coach,
        place.berthNo,
        place.half,
      ],
    );
  }
  tx.run("DELETE FROM allocations WHERE run = ? AND holder = ?", [runId, holder]);
}
