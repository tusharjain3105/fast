import { describe, expect, it } from "bun:test";

import {
  neighbours,
  parseStations,
  parseStops,
  parseTrains,
  type ScheduleRow,
  type StationRow,
  type TrainRow,
} from "../../db/import/transform";

const fixture = (name: string): Promise<unknown> =>
  Bun.file(`${import.meta.dir}/../fixtures/datameet/${name}.json`).json();

async function load(): Promise<{
  stations: StationRow[];
  trains: TrainRow[];
  schedule: ScheduleRow[];
}> {
  const { rows } = parseStations(await fixture("stations"));
  return {
    stations: rows,
    trains: parseTrains(await fixture("trains")).rows,
    schedule: (await fixture("schedules")) as ScheduleRow[],
  };
}

function byCode<T extends { code: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map((row) => [row.code, row]));
}

describe("parseStations()", () => {
  it("skips placeholder codes and stations without coordinates, and counts them", async () => {
    const { rows, skipped } = parseStations(await fixture("stations"));
    const codes = rows.map((row) => row.code);
    expect(codes).not.toContain("XX-BECE");
    expect(codes).not.toContain("BJUP");
    expect(skipped).toBe(2);
  });

  it("passes a station's zone through", async () => {
    const bct = parseStations(await fixture("stations")).rows.find((row) => row.code === "BCT");
    expect(bct?.zone).toBe("WR");
  });

  it("keeps code, title-cased name, zone and coordinates", async () => {
    const ndls = parseStations(await fixture("stations")).rows.find((row) => row.code === "NDLS");
    expect(ndls?.name).toBe("New Delhi");
    // datameet leaves the zone blank for some major stations; it is passed through as null.
    expect(ndls?.zone).toBeNull();
    expect(ndls?.lat).toBeGreaterThan(28);
    expect(ndls?.lng).toBeGreaterThan(77);
  });
});

describe("parseTrains()", () => {
  it("keeps reservable types and drops passenger trains", async () => {
    const numbers = parseTrains(await fixture("trains")).rows.map((train) => train.number);
    expect(numbers).toContain("12951");
    expect(numbers).not.toContain("59441");
  });

  it("carries type, endpoints, distance and class flags", async () => {
    const rajdhani = parseTrains(await fixture("trains")).rows.find(
      (train) => train.number === "12951",
    );
    expect(rajdhani).toMatchObject({
      type: "Raj",
      fromCode: "BCT",
      toCode: "NDLS",
      distanceKm: 1384,
    });
    expect(JSON.parse(rajdhani?.classFlags ?? "{}").third_ac).toBe(1);
  });
});

describe("parseStops()", () => {
  it("keeps origin, halts and destination in order, dropping passing points", async () => {
    const data = await load();
    const stops = parseStops(
      data.schedule,
      new Map(data.trains.map((t) => [t.number, t])),
      byCode(data.stations),
    ).rows;
    const rajdhani = stops.filter((stop) => stop.train === "12951");
    expect(rajdhani.map((stop) => stop.station)).toEqual([
      "BCT",
      "ST",
      "BRC",
      "RTM",
      "KOTA",
      "NDLS",
    ]);
    expect(rajdhani.map((stop) => stop.seq)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("origin has no arrival, destination no departure, and day offsets carry over midnight", async () => {
    const data = await load();
    const stops = parseStops(
      data.schedule,
      new Map(data.trains.map((t) => [t.number, t])),
      byCode(data.stations),
    ).rows;
    const rajdhani = stops.filter((stop) => stop.train === "12951");
    expect(rajdhani[0]).toMatchObject({ arrMin: null, depMin: 1000, dayOffset: 1, distanceKm: 0 });
    expect(rajdhani.at(-1)).toMatchObject({
      arrMin: 510,
      depMin: null,
      dayOffset: 2,
      distanceKm: 1384,
    });
  });

  it("distances grow along the route and end at the train's distance", async () => {
    const data = await load();
    const stops = parseStops(
      data.schedule,
      new Map(data.trains.map((t) => [t.number, t])),
      byCode(data.stations),
    ).rows;
    const distances = stops.filter((stop) => stop.train === "12952").map((stop) => stop.distanceKm);
    for (let index = 1; index < distances.length; index++) {
      expect(distances[index]).toBeGreaterThan(distances[index - 1] ?? 0);
    }
  });

  it("drops a train left with fewer than 2 known stops, keeps one with exactly 2", () => {
    const stations = byCode<StationRow>([
      { code: "AAA", name: "A", state: null, zone: "NR", lat: 28, lng: 77 },
      { code: "BBB", name: "B", state: null, zone: "NR", lat: 29, lng: 77 },
    ]);
    const train = (number: string): TrainRow => ({
      number,
      name: number,
      type: "Exp",
      zone: "NR",
      fromCode: "AAA",
      toCode: "BBB",
      distanceKm: 100,
      classFlags: "{}",
      returnTrain: null,
    });
    const row = (
      number: string,
      code: string,
      arrival: string,
      departure: string,
    ): ScheduleRow => ({
      train_number: number,
      station_code: code,
      arrival,
      departure,
      day: 1,
    });
    const schedule = [
      row("11111", "AAA", "None", "10:00:00"),
      row("11111", "BBB", "12:00:00", "None"),
      row("22222", "AAA", "None", "10:00:00"),
      row("22222", "ZZZ", "12:00:00", "None"),
    ];
    const trains = new Map([
      ["11111", train("11111")],
      ["22222", train("22222")],
    ]);
    const kept = new Set(parseStops(schedule, trains, stations).rows.map((stop) => stop.train));
    expect(kept).toEqual(new Set(["11111"]));
  });
});

describe("parseStops(): missing days", () => {
  it("a stop with no day carries the previous stop's day", () => {
    const stations = new Map<string, StationRow>([
      ["AAA", { code: "AAA", name: "A", state: null, zone: null, lat: 28, lng: 77 }],
      ["BBB", { code: "BBB", name: "B", state: null, zone: null, lat: 28.5, lng: 77 }],
      ["CCC", { code: "CCC", name: "C", state: null, zone: null, lat: 29, lng: 77 }],
    ]);
    const trains = new Map<string, TrainRow>([
      [
        "33333",
        {
          number: "33333",
          name: "T",
          type: "Exp",
          zone: null,
          fromCode: "AAA",
          toCode: "CCC",
          distanceKm: 0,
          classFlags: "{}",
          returnTrain: null,
        },
      ],
    ]);
    const schedule = [
      {
        train_number: "33333",
        station_code: "AAA",
        arrival: "None",
        departure: "22:00:00",
        day: 1,
      },
      {
        train_number: "33333",
        station_code: "BBB",
        arrival: "23:50:00",
        departure: "23:55:00",
        day: 2,
      },
      {
        train_number: "33333",
        station_code: "CCC",
        arrival: "01:00:00",
        departure: "None",
        day: null,
      },
    ] as unknown as ScheduleRow[];
    expect(parseStops(schedule, trains, stations).rows.map((stop) => stop.dayOffset)).toEqual([
      1, 2, 2,
    ]);
  });
});

describe("parseStops(): untimed points", () => {
  it("drops a mid-route row with no times", () => {
    const stations = new Map<string, StationRow>(
      ["AAA", "BBB", "CCC"].map((code, index) => [
        code,
        { code, name: code, state: null, zone: null, lat: 28 + index, lng: 77 },
      ]),
    );
    const trains = new Map<string, TrainRow>([
      [
        "44444",
        {
          number: "44444",
          name: "T",
          type: "Exp",
          zone: null,
          fromCode: "AAA",
          toCode: "CCC",
          distanceKm: 0,
          classFlags: "{}",
          returnTrain: null,
        },
      ],
    ]);
    const schedule: ScheduleRow[] = [
      {
        train_number: "44444",
        station_code: "AAA",
        arrival: "None",
        departure: "08:00:00",
        day: 1,
      },
      { train_number: "44444", station_code: "BBB", arrival: "None", departure: "None", day: 1 },
      {
        train_number: "44444",
        station_code: "CCC",
        arrival: "10:00:00",
        departure: "None",
        day: 1,
      },
    ];
    expect(parseStops(schedule, trains, stations).rows.map((stop) => stop.station)).toEqual([
      "AAA",
      "CCC",
    ]);
  });
});

describe("parseStops(): untimed endpoints", () => {
  it("drops a train whose first known stop has no departure", () => {
    const stations = new Map<string, StationRow>(
      ["AAA", "BBB"].map((code, index) => [
        code,
        { code, name: code, state: null, zone: null, lat: 28 + index, lng: 77 },
      ]),
    );
    const trains = new Map<string, TrainRow>([
      [
        "55555",
        {
          number: "55555",
          name: "T",
          type: "Exp",
          zone: null,
          fromCode: "AAA",
          toCode: "BBB",
          distanceKm: 0,
          classFlags: "{}",
          returnTrain: null,
        },
      ],
    ]);
    const schedule: ScheduleRow[] = [
      { train_number: "55555", station_code: "AAA", arrival: "None", departure: "None", day: 1 },
      {
        train_number: "55555",
        station_code: "BBB",
        arrival: "10:00:00",
        departure: "None",
        day: 1,
      },
    ];
    expect(parseStops(schedule, trains, stations).rows).toEqual([]);
  });
});

describe("parseStops(): halts across midnight", () => {
  it("a halt that arrives before midnight and leaves after it departs on the next day", () => {
    const stations = new Map<string, StationRow>(
      ["AAA", "BBB", "CCC"].map((code, index) => [
        code,
        { code, name: code, state: null, zone: null, lat: 28 + index, lng: 77 },
      ]),
    );
    const trains = new Map<string, TrainRow>([
      [
        "66666",
        {
          number: "66666",
          name: "T",
          type: "Exp",
          zone: null,
          fromCode: "AAA",
          toCode: "CCC",
          distanceKm: 0,
          classFlags: "{}",
          returnTrain: null,
        },
      ],
    ]);
    const schedule: ScheduleRow[] = [
      {
        train_number: "66666",
        station_code: "AAA",
        arrival: "None",
        departure: "20:00:00",
        day: 1,
      },
      {
        train_number: "66666",
        station_code: "BBB",
        arrival: "23:50:00",
        departure: "00:05:00",
        day: 1,
      },
      {
        train_number: "66666",
        station_code: "CCC",
        arrival: "02:00:00",
        departure: "None",
        day: 2,
      },
    ];
    const stops = parseStops(schedule, trains, stations).rows;
    expect(stops.map((stop) => [stop.dayOffset, stop.depDayOffset])).toEqual([
      [1, 1],
      [1, 2],
      [2, 2],
    ]);
  });
});

describe("import report", () => {
  it("counts every train it drops, by reason", () => {
    const stations = new Map<string, StationRow>(
      ["AAA", "BBB"].map((code, index) => [
        code,
        { code, name: code, state: null, zone: null, lat: 28 + index, lng: 77 },
      ]),
    );
    const make = (number: string): TrainRow => ({
      number,
      name: "T",
      type: "Exp",
      zone: null,
      fromCode: "AAA",
      toCode: "BBB",
      distanceKm: 0,
      classFlags: "{}",
      returnTrain: null,
    });
    const trains = new Map(["1", "2", "3", "4"].map((n) => [n, make(n)]));
    const schedule: ScheduleRow[] = [
      // 1: fine
      { train_number: "1", station_code: "AAA", arrival: "None", departure: "08:00:00", day: 1 },
      { train_number: "1", station_code: "BBB", arrival: "09:00:00", departure: "None", day: 1 },
      // 2: untimed at the start
      { train_number: "2", station_code: "AAA", arrival: "None", departure: "None", day: 1 },
      { train_number: "2", station_code: "BBB", arrival: "09:00:00", departure: "None", day: 1 },
      // 3: origin station unknown (skipped by parseStations)
      { train_number: "3", station_code: "ZZZ", arrival: "None", departure: "07:00:00", day: 1 },
      {
        train_number: "3",
        station_code: "AAA",
        arrival: "08:00:00",
        departure: "08:05:00",
        day: 1,
      },
      { train_number: "3", station_code: "BBB", arrival: "09:00:00", departure: "None", day: 1 },
      // 4: one halt only
      { train_number: "4", station_code: "AAA", arrival: "None", departure: "08:00:00", day: 1 },
    ];
    const { rows, dropped } = parseStops(schedule, trains, stations);
    expect(new Set(rows.map((stop) => stop.train))).toEqual(new Set(["1"]));
    expect(dropped).toEqual({ untimed: 1, unknownEndpoint: 1, tooFewHalts: 1 });
  });

  it("parseTrains counts trains it skips; parseStations rejects 0,0 coordinates", () => {
    const trains = parseTrains({
      features: [
        {
          geometry: null,
          properties: { number: "1", type: "Pass", from_station_code: "A", to_station_code: "B" },
        },
        {
          geometry: null,
          properties: { number: "2", type: "Exp", from_station_code: "A", to_station_code: "B" },
        },
      ],
    });
    expect(trains.rows).toHaveLength(1);
    expect(trains.skipped).toBe(1);
    const stations = parseStations({
      features: [
        { geometry: { coordinates: [0, 0] }, properties: { code: "NUL", name: "Null Island" } },
      ],
    });
    expect(stations.rows).toEqual([]);
    expect(stations.skipped).toBe(1);
  });
});

describe("neighbours()", () => {
  it("pairs stations within the distance both ways and leaves far ones out", () => {
    const rows: StationRow[] = [
      { code: "CSTM", name: "Mumbai CSMT", state: null, zone: "CR", lat: 18.9398, lng: 72.8355 },
      { code: "MSD", name: "Masjid", state: null, zone: "CR", lat: 18.9518, lng: 72.8384 },
      { code: "FAR", name: "Far", state: null, zone: "CR", lat: 19.01, lng: 72.84 },
    ];
    const pairs = neighbours(rows, 5);
    expect(pairs.map((pair) => `${pair.a}-${pair.b}`).sort()).toEqual(["CSTM-MSD", "MSD-CSTM"]);
    expect(pairs[0]?.km).toBeGreaterThan(1);
    expect(pairs[0]?.km).toBeLessThan(2);
  });
});
