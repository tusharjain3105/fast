import "../helpers/db";
import { beforeAll, describe, expect, it } from "bun:test";

import { connectionOptions } from "../../server/domain/planner/connections.server";
import { db } from "../helpers/db";

const tx = db._db;
const D = "2027-11-10";
const at = (local: string): number => Date.parse(`${local}+05:30`);

/** A small network with no direct PA to PC train, only ways to change. PB2 is 2.4 km from PB. */
beforeAll(() => {
  const station = tx.prepare(
    "INSERT OR IGNORE INTO stations (code, name, state, zone, lat, lng) VALUES (?, ?, NULL, 'XR', ?, ?)",
  );
  station.run("PA", "Plan A", 20, 75);
  station.run("PB", "Plan B", 21, 75);
  station.run("PB2", "Plan B Two", 21.02, 75.01);
  station.run("PC", "Plan C", 23, 75);
  tx.run(
    "INSERT OR IGNORE INTO station_neighbours (a, b, km) VALUES ('PB', 'PB2', 2.4), ('PB2', 'PB', 2.4)",
  );
  const train = (
    number: string,
    stops: [string, number | null, number | null, number, number][],
  ): void => {
    tx.run(
      "INSERT OR IGNORE INTO trains (number, name, type, zone, from_code, to_code, distance_km, class_flags) VALUES (?, ?, 'Exp', 'XR', ?, ?, 300, '{}')",
      [number, `Train ${number}`, stops[0]?.[0] ?? "", stops.at(-1)?.[0] ?? ""],
    );
    stops.forEach(([code, arr, dep, day, km], seq) => {
      tx.run(
        "INSERT OR IGNORE INTO train_stops (train, seq, station, arr_min, dep_min, day_offset, dep_day_offset, distance_km) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [number, seq, code, arr, dep, day, day, km],
      );
    });
  };
  train("90001", [
    ["PA", null, 360, 1, 0],
    ["PB", 540, null, 1, 150],
  ]); // PA 06:00 -> PB 09:00
  train("90002", [
    ["PB", null, 630, 1, 0],
    ["PC", 1080, null, 1, 300],
  ]); // PB 10:30 -> PC 18:00
  train("90003", [
    ["PB2", null, 660, 1, 0],
    ["PC", 1050, null, 1, 290],
  ]); // PB2 11:00 -> PC 17:30
  train("90004", [
    ["PB", null, 560, 1, 0],
    ["PC", 900, null, 1, 300],
  ]); // PB 09:20 -> PC 15:00 (20 min layover)
  train("90005", [
    ["PA", null, 1200, 1, 0],
    ["PB", 1410, null, 1, 150],
  ]); // PA 20:00 -> PB 23:30
  train("90006", [
    ["PB", null, 120, 1, 0],
    ["PC", 420, null, 1, 300],
  ]); // PB 02:00 -> PC 07:00
});

describe("connectionOptions()", () => {
  it("finds a change of train at a common halt, with the layover inside the window", () => {
    const options = connectionOptions("PA", "PC", D, "SL", "GN");
    const change = options.find(
      (option) => option.legs.map((leg) => leg.train).join("+") === "90001+90002",
    );
    expect(change?.kind).toBe("connection");
    expect(change?.legs[0]?.toCode).toBe("PB");
    expect(change?.legs[1]?.fromCode).toBe("PB");
    expect(change?.arrives).toBe(at(`${D}T18:00:00`));
  });

  it("finds a change to a nearby station, counting the road time", () => {
    const options = connectionOptions("PA", "PC", D, "SL", "GN");
    const transfer = options.find(
      (option) => option.legs.map((leg) => leg.train).join("+") === "90001+90003",
    );
    expect(transfer?.kind).toBe("transfer");
    expect(transfer?.transfer).toMatchObject({ fromCode: "PB", toCode: "PB2", km: 2.4 });
    expect(transfer?.transfer?.minutes).toBe(40);
    expect(transfer?.risks).toContain("road-transfer");
  });

  it("refuses a layover shorter than 45 minutes", () => {
    const options = connectionOptions("PA", "PC", D, "SL", "GN");
    expect(options.some((option) => option.legs.some((leg) => leg.train === "90004"))).toBe(false);
  });

  it("dates an overnight change on the next day", () => {
    const options = connectionOptions("PA", "PC", D, "SL", "GN");
    const overnight = options.find(
      (option) => option.legs.map((leg) => leg.train).join("+") === "90005+90006",
    );
    expect(overnight?.legs[1]?.boardDate).toBe("2027-11-11");
    expect(overnight?.arrives).toBe(at("2027-11-11T07:00:00"));
    expect(overnight?.risks).toContain("overnight-wait");
  });

  it("orders by arrival", () => {
    const arrivals = connectionOptions("PA", "PC", D, "SL", "GN").map((option) => option.arrives);
    expect(arrivals).toEqual([...arrivals].sort((a, b) => a - b));
  });
});
