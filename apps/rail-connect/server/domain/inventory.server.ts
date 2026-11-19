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
  /** One holder per passenger ("<pnr>/<seq>"), so each can be released on their own. */
  passengers: { holder: string; berthPref: string }[];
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
  // After the chart is prepared the run takes no new bookings.
  if (run.status !== "scheduled") return { kind: "REGRET" };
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

/** The status a passenger is shown for an allocation. */
export function describe(allocation: Allocation): string {
  if (allocation.kind === "CNF")
    return `CNF/${allocation.coach}/${allocation.berthNo}/${allocation.berthType}`;
  if (allocation.kind === "RAC")
    return `RAC ${allocation.position}/${allocation.coach}/${allocation.berthNo}`;
  if (allocation.kind === "WL") return `WL ${allocation.position}`;
  return "REGRET";
}

const MARK =
  "UPDATE berths SET occupied = ? WHERE run = ? AND coach = ? AND berth_no = ? AND half = ?";

function take(tx: Database, runId: number, place: PlaceRow, fromSeq: number, toSeq: number): void {
  tx.run(MARK, [
    occupy(place.occupied, fromSeq, toSeq),
    runId,
    place.coach,
    place.berthNo,
    place.half,
  ]);
}

export function allocate(tx: Database, request: AllocationRequest): Allocation[] {
  const { runId, cls, quota, fromSeq, toSeq } = request;
  const save = tx.prepare(
    `INSERT INTO allocations (run, holder, kind, cls, quota, coach, berth_no, half, from_seq, to_seq, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const free = places(tx, runId, cls, quota).filter((p) => isFree(p.occupied, fromSeq, toSeq));
  const chosen = choose(free, request.passengers);
  const halves = racFor(quota)
    ? places(tx, runId, cls, "RAC").filter((p) => isFree(p.occupied, fromSeq, toSeq))
    : [];

  return chosen.map((place, index): Allocation => {
    const holder = request.passengers[index]?.holder ?? "";
    if (place !== undefined) {
      take(tx, runId, place, fromSeq, toSeq);
      const allocation: Allocation = {
        kind: "CNF",
        coach: place.coach,
        berthNo: place.berthNo,
        berthType: place.berthType,
      };
      save.run(
        runId,
        holder,
        "CNF",
        cls,
        quota,
        place.coach,
        place.berthNo,
        0,
        fromSeq,
        toSeq,
        describe(allocation),
      );
      return allocation;
    }
    const half = halves.shift();
    if (half !== undefined) {
      take(tx, runId, half, fromSeq, toSeq);
      const allocation: Allocation = {
        kind: "RAC",
        coach: half.coach,
        berthNo: half.berthNo,
        half: half.half === 1 ? 1 : 2,
        position: queued(tx, runId, cls, quota, "RAC") + 1,
      };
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
        describe(allocation),
      );
      return allocation;
    }
    const position = queued(tx, runId, cls, quota, "WL") + 1;
    if (position > railConfig.classes[cls].maxWaitlist) return { kind: "REGRET" };
    const allocation: Allocation = { kind: "WL", position };
    save.run(
      runId,
      holder,
      "WL",
      cls,
      quota,
      null,
      null,
      null,
      fromSeq,
      toSeq,
      describe(allocation),
    );
    return allocation;
  });
}

interface AllocationRow {
  id: number;
  holder: string;
  kind: "CNF" | "RAC" | "WL";
  coach: string | null;
  berthNo: number | null;
  half: number | null;
  fromSeq: number;
  toSeq: number;
  status: string;
}

const ALLOCATION_COLUMNS =
  "id, holder, kind, coach, berth_no AS berthNo, half, from_seq AS fromSeq, to_seq AS toSeq, status";

function freePlace(
  place: { coach: string | null; berthNo: number | null; half: number | null },
  row: AllocationRow,
  tx: Database,
  runId: number,
): void {
  const current = tx
    .query("SELECT occupied FROM berths WHERE run = ? AND coach = ? AND berth_no = ? AND half = ?")
    .get(runId, place.coach, place.berthNo, place.half) as { occupied: Uint8Array } | null;
  if (current === null) return;
  tx.run(MARK, [
    release(current.occupied, row.fromSeq, row.toSeq),
    runId,
    place.coach,
    place.berthNo,
    place.half,
  ]);
}

/** Frees what the given holders were given on a run: places, RAC halves and waitlist slots. */
export function releaseHolders(tx: Database, runId: number, holders: readonly string[]): void {
  for (const holder of holders) {
    const held = tx
      .query(`SELECT ${ALLOCATION_COLUMNS} FROM allocations WHERE run = ? AND holder = ?`)
      .all(runId, holder) as AllocationRow[];
    for (const row of held) if (row.coach !== null) freePlace(row, row, tx, runId);
    tx.run("DELETE FROM allocations WHERE run = ? AND holder = ?", [runId, holder]);
  }
}

/** Frees every passenger of a booking (holders "<pnr>/<seq>"), on whichever run. */
export function releaseBooking(tx: Database, pnr: string): void {
  const rows = tx
    .query("SELECT DISTINCT run, holder FROM allocations WHERE holder LIKE ? ESCAPE '\\'")
    .all(`${pnr}/%`) as { run: number; holder: string }[];
  for (const row of rows) releaseHolders(tx, row.run, [row.holder]);
}

export function statusOf(tx: Database, runId: number, holder: string): string | null {
  const row = tx
    .query("SELECT status FROM allocations WHERE run = ? AND holder = ?")
    .get(runId, holder) as {
    status: string;
  } | null;
  return row?.status ?? null;
}

export interface Promotion {
  holder: string;
  from: string;
  to: string;
}

/**
 * After places were released: RAC passengers move to free confirmed places first, then the
 * waitlist moves to confirmed places or RAC halves, oldest first, only where the free places
 * cover their whole journey. RAC and WL numbers then close up. Answers every holder whose
 * status changed, oldest first.
 */
export function promote(
  tx: Database,
  runId: number,
  cls: ClassCode,
  quota: QuotaCode,
): Promotion[] {
  const queue = (kind: "RAC" | "WL"): AllocationRow[] =>
    tx
      .query(
        `SELECT ${ALLOCATION_COLUMNS} FROM allocations WHERE run = ? AND cls = ? AND quota = ? AND kind = ? ORDER BY id`,
      )
      .all(runId, cls, quota, kind) as AllocationRow[];
  const move = tx.prepare(
    "UPDATE allocations SET kind = ?, coach = ?, berth_no = ?, half = ? WHERE id = ?",
  );
  const freeFor = (pool: QuotaCode | "RAC", row: AllocationRow): PlaceRow | undefined =>
    places(tx, runId, cls, pool).find((place) => isFree(place.occupied, row.fromSeq, row.toSeq));

  for (const row of queue("RAC")) {
    const place = freeFor(quota, row);
    if (place === undefined) continue;
    freePlace(row, row, tx, runId);
    take(tx, runId, place, row.fromSeq, row.toSeq);
    move.run("CNF", place.coach, place.berthNo, 0, row.id);
  }
  for (const row of queue("WL")) {
    const place = freeFor(quota, row);
    if (place !== undefined) {
      take(tx, runId, place, row.fromSeq, row.toSeq);
      move.run("CNF", place.coach, place.berthNo, 0, row.id);
      continue;
    }
    const half = racFor(quota) ? freeFor("RAC", row) : undefined;
    if (half === undefined) continue;
    take(tx, runId, half, row.fromSeq, row.toSeq);
    move.run("RAC", half.coach, half.berthNo, half.half, row.id);
  }

  // Everyone's status from where they now are, numbered in booking order.
  const berthType = (coach: string | null, berthNo: number | null): BerthType =>
    (
      tx
        .query(
          "SELECT berth_type AS t FROM berths WHERE run = ? AND coach = ? AND berth_no = ? LIMIT 1",
        )
        .get(runId, coach, berthNo) as { t: BerthType } | null
    )?.t ?? "LB";
  const all = tx
    .query(
      `SELECT ${ALLOCATION_COLUMNS} FROM allocations WHERE run = ? AND cls = ? AND quota = ? ORDER BY id`,
    )
    .all(runId, cls, quota) as AllocationRow[];
  const counters = { RAC: 0, WL: 0 };
  const changes: Promotion[] = [];
  for (const row of all) {
    const now =
      row.kind === "CNF"
        ? describe({
            kind: "CNF",
            coach: row.coach ?? "",
            berthNo: row.berthNo ?? 0,
            berthType: berthType(row.coach, row.berthNo),
          })
        : row.kind === "RAC"
          ? describe({
              kind: "RAC",
              coach: row.coach ?? "",
              berthNo: row.berthNo ?? 0,
              half: row.half === 2 ? 2 : 1,
              position: ++counters.RAC,
            })
          : describe({ kind: "WL", position: ++counters.WL });
    if (now === row.status) continue;
    tx.run("UPDATE allocations SET status = ? WHERE id = ?", [now, row.id]);
    changes.push({ holder: row.holder, from: row.status, to: now });
  }
  return changes;
}
