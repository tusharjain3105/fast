// Pure transforms from datameet's railways JSON (CC0, github.com/datameet/railways) to our rows.
import { TRAIN_TYPES, type TrainType } from "../../configs/rail.config";

export interface StationRow {
  code: string;
  name: string;
  state: string | null;
  zone: string | null;
  lat: number;
  lng: number;
}

export interface TrainRow {
  number: string;
  name: string;
  type: TrainType;
  zone: string | null;
  fromCode: string;
  toCode: string;
  distanceKm: number;
  /** JSON of datameet's ClassFlags. */
  classFlags: string;
  returnTrain: string | null;
}

export interface ScheduleRow {
  train_number: string;
  station_code: string;
  arrival: string;
  departure: string;
  day: number;
}

export interface StopRow {
  train: string;
  seq: number;
  station: string;
  arrMin: number | null;
  depMin: number | null;
  dayOffset: number;
  distanceKm: number;
}

export interface NeighbourRow {
  a: string;
  b: string;
  km: number;
}

interface Feature {
  geometry: { coordinates: unknown } | null;
  properties: Record<string, unknown>;
}

const PLACEHOLDER_CODE = /^(XX|YY)-/;
const FLAG_KEYS = ["first_ac", "second_ac", "third_ac", "sleeper", "chair_car", "first_class"];

function features(geo: unknown): Feature[] {
  const list = (geo as { features?: unknown }).features;
  return Array.isArray(list) ? (list as Feature[]) : [];
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function titleCase(name: string): string {
  return name.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function parseStations(geo: unknown): { rows: StationRow[]; skipped: number } {
  const rows: StationRow[] = [];
  let skipped = 0;
  for (const feature of features(geo)) {
    const code = text(feature.properties.code);
    const coordinates = feature.geometry?.coordinates;
    if (code === null || PLACEHOLDER_CODE.test(code) || !Array.isArray(coordinates)) {
      skipped++;
      continue;
    }
    const [lng, lat] = coordinates as [number, number];
    rows.push({
      code,
      name: titleCase(text(feature.properties.name) ?? code),
      state: text(feature.properties.state),
      zone: text(feature.properties.zone),
      lat,
      lng,
    });
  }
  return { rows, skipped };
}

export function parseTrains(geo: unknown): TrainRow[] {
  const rows: TrainRow[] = [];
  for (const { properties: p } of features(geo)) {
    const type = p.type as TrainType;
    const number = text(p.number);
    const fromCode = text(p.from_station_code);
    const toCode = text(p.to_station_code);
    if (!TRAIN_TYPES.includes(type) || number === null || fromCode === null || toCode === null) {
      continue;
    }
    const flags = Object.fromEntries(FLAG_KEYS.map((key) => [key, p[key] === 1 ? 1 : 0]));
    rows.push({
      number,
      name: text(p.name) ?? number,
      type,
      zone: text(p.zone),
      fromCode,
      toCode,
      distanceKm: typeof p.distance === "number" ? p.distance : 0,
      classFlags: JSON.stringify(flags),
      returnTrain: text(p.return_train),
    });
  }
  return rows;
}

function minutes(time: string): number | null {
  const match = /^(\d{2}):(\d{2})/.exec(time);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Some datameet rows have no day; a halt then runs on the same day as the one before it.
function dayOf(halts: ScheduleRow[], index: number): number {
  for (let at = index; at >= 0; at--) {
    const day = halts[at]?.day;
    if (typeof day === "number") return day;
  }
  return 1;
}

/**
 * Halting stops per train. datameet lists every station a train passes; a passing point has
 * the same arrival and departure, so only the origin, destination and real halts are kept.
 * datameet has no per-stop distance: it is the straight-line distance between stops,
 * accumulated and scaled so the last stop matches the train's published distance.
 */
export function parseStops(
  schedule: ScheduleRow[],
  trains: Map<string, TrainRow>,
  stations: Map<string, StationRow>,
): StopRow[] {
  const byTrain = new Map<string, ScheduleRow[]>();
  for (const row of schedule) {
    if (!trains.has(row.train_number)) continue;
    const list = byTrain.get(row.train_number) ?? [];
    list.push(row);
    byTrain.set(row.train_number, list);
  }

  const out: StopRow[] = [];
  for (const [number, rows] of byTrain) {
    const train = trains.get(number);
    if (train === undefined) continue;
    const known = rows.filter((row) => stations.has(row.station_code));
    const halts = known.filter((row, index) => {
      if (index === 0 || index === known.length - 1) return true;
      return (
        minutes(row.arrival) !== null &&
        minutes(row.departure) !== null &&
        row.arrival !== row.departure
      );
    });
    if (halts.length < 2) continue;
    // A train we cannot time at either end cannot be searched or booked.
    if (minutes(halts[0]?.departure ?? "") === null) continue;
    if (minutes(halts.at(-1)?.arrival ?? "") === null) continue;

    let travelled = 0;
    const raw = halts.map((row, index) => {
      const previous = halts[index - 1];
      if (previous !== undefined) {
        const from = stations.get(previous.station_code);
        const to = stations.get(row.station_code);
        if (from !== undefined && to !== undefined) travelled += haversineKm(from, to);
      }
      return { row, travelled };
    });
    const scale = travelled > 0 && train.distanceKm > 0 ? train.distanceKm / travelled : 1;
    const last = halts.length - 1;

    raw.forEach(({ row, travelled: along }, seq) => {
      out.push({
        train: number,
        seq,
        station: row.station_code,
        arrMin: seq === 0 ? null : minutes(row.arrival),
        depMin: seq === last ? null : minutes(row.departure),
        dayOffset: dayOf(halts, seq),
        distanceKm:
          seq === last && train.distanceKm > 0 ? train.distanceKm : Math.round(along * scale),
      });
    });
  }
  return out;
}

/** Station pairs within maxKm of each other, both directions, using a 0.1 degree grid. */
export function neighbours(stations: StationRow[], maxKm: number): NeighbourRow[] {
  const cell = 0.1;
  const key = (lat: number, lng: number): string =>
    `${Math.floor(lat / cell)}:${Math.floor(lng / cell)}`;
  const grid = new Map<string, StationRow[]>();
  for (const station of stations) {
    const k = key(station.lat, station.lng);
    grid.set(k, [...(grid.get(k) ?? []), station]);
  }
  const out: NeighbourRow[] = [];
  for (const a of stations) {
    const baseLat = Math.floor(a.lat / cell);
    const baseLng = Math.floor(a.lng / cell);
    for (let dLat = -1; dLat <= 1; dLat++) {
      for (let dLng = -1; dLng <= 1; dLng++) {
        for (const b of grid.get(`${baseLat + dLat}:${baseLng + dLng}`) ?? []) {
          if (a.code === b.code) continue;
          const km = haversineKm(a, b);
          if (km <= maxKm) out.push({ a: a.code, b: b.code, km: Math.round(km * 10) / 10 });
        }
      }
    }
  }
  return out;
}
