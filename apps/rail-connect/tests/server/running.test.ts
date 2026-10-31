import { describe, expect, it } from "bun:test";

import { type SimStop, simulate } from "../../server/domain/running";

// 12951-like: leaves BCT 16:40 day 1, arrives NDLS 08:30 day 2, a halt across midnight.
const STOPS: SimStop[] = [
  {
    seq: 0,
    station: "BCT",
    arrMin: null,
    depMin: 1000,
    dayOffset: 1,
    depDayOffset: 1,
    distanceKm: 0,
  },
  {
    seq: 1,
    station: "ST",
    arrMin: 1170,
    depMin: 1175,
    dayOffset: 1,
    depDayOffset: 1,
    distanceKm: 263,
  },
  {
    seq: 2,
    station: "BRC",
    arrMin: 1290,
    depMin: 1300,
    dayOffset: 1,
    depDayOffset: 1,
    distanceKm: 392,
  },
  {
    seq: 3,
    station: "RTM",
    arrMin: 1435,
    depMin: 3,
    dayOffset: 1,
    depDayOffset: 2,
    distanceKm: 653,
  },
  {
    seq: 4,
    station: "KOTA",
    arrMin: 225,
    depMin: 235,
    dayOffset: 2,
    depDayOffset: 2,
    distanceKm: 918,
  },
  {
    seq: 5,
    station: "NDLS",
    arrMin: 510,
    depMin: null,
    dayOffset: 2,
    depDayOffset: 2,
    distanceKm: 1384,
  },
];
const at = (local: string): number => Date.parse(`${local}+05:30`);
const run = (now: number, type = "Raj", date = "2026-12-01", train = "12951") =>
  simulate({ train, type, date, stops: STOPS, now });

describe("simulate(): phases", () => {
  it("is deterministic", () => {
    expect(run(at("2026-12-01T22:00:00"))).toEqual(run(at("2026-12-01T22:00:00")));
  });

  it("before departure: not started, no delay yet", () => {
    const status = run(at("2026-12-01T12:00:00"));
    expect(status.phase).toBe("not-started");
    expect(status.delayMin).toBe(0);
    expect(status.lastSeq).toBeNull();
  });

  it("long after arrival: arrived", () => {
    expect(run(at("2026-12-03T12:00:00")).phase).toBe("arrived");
  });

  it("on the way: between two consecutive halts, progress within 0..1", () => {
    const status = run(at("2026-12-01T22:30:00"));
    expect(status.phase).toBe("running");
    expect(status.nextSeq).toBe((status.lastSeq ?? -1) + 1);
    expect(status.progress).toBeGreaterThanOrEqual(0);
    expect(status.progress).toBeLessThanOrEqual(1);
  });

  it("expected times keep the day: NDLS is expected the next morning", () => {
    const status = run(at("2026-12-01T22:30:00"));
    const ndls = status.stops.at(-1)?.expectedArr ?? 0;
    expect(ndls).toBeGreaterThanOrEqual(at("2026-12-02T08:25:00"));
  });
});

describe("simulate(): delays", () => {
  it("never shows a train more than 5 minutes early", () => {
    for (let day = 1; day <= 60; day++) {
      const date = `2027-01-${String(((day - 1) % 28) + 1).padStart(2, "0")}`;
      const status = simulate({
        train: `T${day}`,
        type: "Exp",
        date,
        stops: STOPS,
        now: at("2027-03-01T00:00:00"),
      });
      status.stops.forEach((stop, index) => {
        const scheduled = STOPS[index];
        if (stop.expectedArr === null || scheduled?.arrMin === null || scheduled === undefined)
          return;
        const base =
          Date.parse(`${date}T00:00:00+05:30`) +
          ((scheduled.dayOffset - 1) * 1440 + (scheduled.arrMin ?? 0)) * 60_000;
        expect(stop.expectedArr - base).toBeGreaterThanOrEqual(-5 * 60_000);
      });
    }
  });

  it("premium trains run late less often than mail and express", () => {
    const mean = (type: string): number => {
      let total = 0;
      for (let i = 0; i < 200; i++) {
        const status = simulate({
          train: `X${i}`,
          type,
          date: "2027-02-01",
          stops: STOPS,
          now: at("2027-02-05T00:00:00"),
        });
        total += status.delayMin;
      }
      return total / 200;
    };
    expect(mean("Raj")).toBeLessThan(mean("Mail"));
  });
});

describe("runningStatus() adapter", () => {
  it("answers for a known train and null for an unknown one", async () => {
    await import("../helpers/db");
    const { runningStatus } = await import("../../server/adapters/rail-data/index.server");
    expect(runningStatus("12951", "2026-12-01", at("2026-12-01T22:00:00"))?.phase).toBe("running");
    expect(runningStatus("99999", "2026-12-01", at("2026-12-01T22:00:00"))).toBeNull();
  });
});

describe("simulate(): bad input", () => {
  it("a date that is not a date gives 'not started', never NaN times", () => {
    const status = simulate({
      train: "12951",
      type: "Raj",
      date: "garbage",
      stops: STOPS,
      now: at("2026-12-01T22:00:00"),
    });
    expect(status.phase).toBe("not-started");
    expect(
      status.stops.every((stop) => stop.expectedArr === null || Number.isFinite(stop.expectedArr)),
    ).toBe(true);
  });
});

describe("defaultRunDate()", () => {
  it("after midnight, picks yesterday's run while it is still on the way", async () => {
    const { defaultRunDate } = await import("../../server/domain/running");
    expect(
      defaultRunDate({ train: "12951", type: "Raj", stops: STOPS, now: at("2026-12-02T01:00:00") }),
    ).toBe("2026-12-01");
  });

  it("otherwise today's run", async () => {
    const { defaultRunDate } = await import("../../server/domain/running");
    expect(
      defaultRunDate({ train: "12951", type: "Raj", stops: STOPS, now: at("2026-12-02T12:00:00") }),
    ).toBe("2026-12-02");
  });
});
