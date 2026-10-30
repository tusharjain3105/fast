import type { Database } from "bun:sqlite";
import { join } from "node:path";

import {
  type DroppedTrains,
  neighbours,
  parseStations,
  parseStops,
  parseTrains,
  type ScheduleRow,
} from "./transform";

export const TRANSFER_KM = 5;

export interface ImportReport {
  stations: number;
  stationsSkipped: number;
  trainsSkipped: number;
  trainsDropped: DroppedTrains;
  trains: number;
  stops: number;
  neighbours: number;
}

/** Replaces the network tables with the datameet files in `dir`, in one transaction. */
export async function loadNetwork(db: Database, dir: string): Promise<ImportReport> {
  const read = (name: string): Promise<unknown> => Bun.file(join(dir, name)).json();
  const { rows: stations, skipped } = parseStations(await read("stations.json"));
  const stationMap = new Map(stations.map((row) => [row.code, row]));
  const { rows: parsedTrains, skipped: trainsSkipped } = parseTrains(await read("trains.json"));
  const trainMap = new Map(parsedTrains.map((row) => [row.number, row]));
  const { rows: stops, dropped } = parseStops(
    (await read("schedules.json")) as ScheduleRow[],
    trainMap,
    stationMap,
  );
  const kept = new Set(stops.map((stop) => stop.train));
  const trains = parsedTrains.filter((train) => kept.has(train.number));
  const pairs = neighbours(stations, TRANSFER_KM);

  db.transaction(() => {
    for (const table of ["station_neighbours", "train_stops", "trains", "stations"]) {
      db.run(`DELETE FROM ${table}`);
    }
    const station = db.prepare(
      "INSERT INTO stations (code, name, state, zone, lat, lng) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const s of stations) station.run(s.code, s.name, s.state, s.zone, s.lat, s.lng);
    const train = db.prepare(
      "INSERT INTO trains (number, name, type, zone, from_code, to_code, distance_km, class_flags, return_train) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const t of trains) {
      train.run(
        t.number,
        t.name,
        t.type,
        t.zone,
        t.fromCode,
        t.toCode,
        t.distanceKm,
        t.classFlags,
        t.returnTrain,
      );
    }
    const stop = db.prepare(
      "INSERT INTO train_stops (train, seq, station, arr_min, dep_min, day_offset, dep_day_offset, distance_km) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const s of stops)
      stop.run(
        s.train,
        s.seq,
        s.station,
        s.arrMin,
        s.depMin,
        s.dayOffset,
        s.depDayOffset,
        s.distanceKm,
      );
    const pair = db.prepare("INSERT INTO station_neighbours (a, b, km) VALUES (?, ?, ?)");
    for (const p of pairs) pair.run(p.a, p.b, p.km);
    db.run(
      "UPDATE stations SET train_count = (SELECT COUNT(DISTINCT train) FROM train_stops WHERE train_stops.station = stations.code)",
    );
  })();

  return {
    stations: stations.length,
    stationsSkipped: skipped,
    trainsSkipped,
    trainsDropped: dropped,
    trains: trains.length,
    stops: stops.length,
    neighbours: pairs.length,
  };
}
