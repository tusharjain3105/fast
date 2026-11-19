import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { validateJourneyDate } from "../../server/domain/dates";
import { trainsBetween } from "../../server/domain/search.server";
import {
  nearbyStations,
  stationByCode,
  suggestStations,
  topStations,
} from "../../server/repo/stations.server";
import { departuresFrom, trainByNumber } from "../../server/repo/trains.server";

describe("stations repo", () => {
  it("stationByCode: normalises case and spaces", () => {
    expect(stationByCode(" ndls ")?.name).toBe("New Delhi");
    expect(stationByCode("NOPE")).toBeNull();
  });

  it("suggestStations: code prefix first, then name prefix", () => {
    const codes = suggestStations("bc").map((station) => station.code);
    expect(codes[0]).toBe("BCT");
    expect(suggestStations("new").map((station) => station.code)).toContain("NDLS");
    expect(suggestStations("")).toEqual([]);
  });

  it("topStations: busiest first", () => {
    const top = topStations(3);
    expect(top).toHaveLength(3);
    expect(top).toContain("BCT");
  });

  it("nearbyStations: neighbours with distance", () => {
    const near = nearbyStations("CSTM");
    expect(near.map((station) => station.code)).toContain("MSD");
  });
});

describe("trains repo", () => {
  it("trainByNumber: train with ordered stops and station names", () => {
    const train = trainByNumber("12951");
    expect(train?.name).toContain("Rajdhani");
    expect(train?.stops.map((stop) => stop.station)).toEqual([
      "BCT",
      "ST",
      "BRC",
      "RTM",
      "KOTA",
      "NDLS",
    ]);
    expect(train?.stops[5]?.stationName).toBe("New Delhi");
    expect(train?.classes).toEqual(["1A", "2A", "3A"]);
    expect(trainByNumber("99999")).toBeNull();
  });

  it("departuresFrom: trains leaving a station, by time", () => {
    const leaving = departuresFrom("KOTA").map((departure) => departure.number);
    expect(leaving).toContain("12951");
    expect(leaving).toContain("12952");
    expect(departuresFrom("BCT").map((departure) => departure.number)).not.toContain("12952");
  });
});

describe("trainsBetween()", () => {
  it("BCT to NDLS: the Rajdhani, 950 minutes, overnight", () => {
    const [option] = trainsBetween("BCT", "NDLS", "2026-11-06");
    expect(option).toMatchObject({
      number: "12951",
      dep: { min: 1000, day: 1 },
      arr: { min: 510, day: 2 },
      durationMin: 950,
      distanceKm: 1384,
    });
  });

  it("direction matters", () => {
    expect(trainsBetween("NDLS", "BCT", "2026-11-06").map((option) => option.number)).toEqual([
      "12952",
    ]);
  });

  it("intermediate pair: distance is the difference along the route", () => {
    const [option] = trainsBetween("ST", "KOTA", "2026-11-06");
    expect(option?.number).toBe("12951");
    expect(option?.distanceKm).toBeGreaterThan(0);
    expect(option?.distanceKm).toBeLessThan(1384);
  });

  it("same station or unknown pair: empty", () => {
    expect(trainsBetween("BCT", "BCT", "2026-11-06")).toEqual([]);
    expect(trainsBetween("BCT", "ZZZZ", "2026-11-06")).toEqual([]);
  });
});

describe("validateJourneyDate()", () => {
  it("accepts today and the last ARP day, refuses the rest", () => {
    expect(validateJourneyDate("2026-10-30", "2026-10-30")).toEqual({ ok: true });
    expect(validateJourneyDate("2027-02-27", "2026-10-30")).toEqual({ ok: true });
    expect(validateJourneyDate("2027-02-28", "2026-10-30")).toEqual({
      ok: false,
      reason: "beyond-arp",
    });
    expect(validateJourneyDate("2026-10-29", "2026-10-30")).toEqual({ ok: false, reason: "past" });
    expect(validateJourneyDate("2026-02-30", "2026-10-30")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(validateJourneyDate("tomorrow", "2026-10-30")).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("resolveStation()", () => {
  it("reads the picker's text, a bare code, or a name", async () => {
    const { resolveStation } = await import("../../server/domain/resolve.server");
    expect(resolveStation("NDLS · New Delhi")?.code).toBe("NDLS");
    expect(resolveStation(" bct ")?.code).toBe("BCT");
    expect(resolveStation("new delhi")?.code).toBe("NDLS");
    expect(resolveStation("")).toBeNull();
    expect(resolveStation("ZZZZQ")).toBeNull();
  });

  it("a typed name whose first word is also a code resolves by name", async () => {
    const { resolveStation } = await import("../../server/domain/resolve.server");
    // "ST" is Surat's code; "st ..." typed as a name must not jump to Surat.
    expect(resolveStation("new delhi")?.code).toBe("NDLS");
    expect(resolveStation("st x unknown place")?.code).not.toBe("ST");
    expect(resolveStation("ST")?.code).toBe("ST");
    expect(resolveStation("ST · Surat")?.code).toBe("ST");
  });

  it("LIKE wildcards match nothing", async () => {
    const { resolveStation } = await import("../../server/domain/resolve.server");
    expect(resolveStation("%")).toBeNull();
    expect(resolveStation("_")).toBeNull();
    expect(suggestStations("%%")).toEqual([]);
  });
});

describe("departures in the past", () => {
  it("boardingTime is the IST departure from the boarding station", async () => {
    const { boardingTime } = await import("../../server/domain/dates");
    expect(boardingTime("2026-11-06", 1000)).toBe(Date.parse("2026-11-06T16:40:00+05:30"));
  });

  it("search leaves out trains that already left today", async () => {
    const { searchWithSeats } = await import("../../server/domain/search.server");
    // 12951 leaves BCT at 16:40 IST.
    const before = searchWithSeats(
      "BCT",
      "NDLS",
      "2026-11-06",
      "GN",
      Date.parse("2026-11-06T16:00:00+05:30"),
    );
    const after = searchWithSeats(
      "BCT",
      "NDLS",
      "2026-11-06",
      "GN",
      Date.parse("2026-11-06T16:41:00+05:30"),
    );
    expect(before.map((o) => o.number)).toContain("12951");
    expect(after.map((o) => o.number)).not.toContain("12951");
  });
});
