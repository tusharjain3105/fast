import "../helpers/db";
import { describe, expect, it } from "bun:test";

import {
  allocate,
  type Allocation,
  availability,
  ensureRun,
  findRun,
  releaseBooking,
} from "../../server/domain/inventory.server";
import { db } from "../helpers/db";

// 12951 in the fixture has 6 halts: 5 segments, seq 0 (BCT) to 5 (NDLS).
const tx = db._db;
let day = 0;
function nextDate(): string {
  day++;
  return `2027-01-${String(day).padStart(2, "0")}`;
}

/** A run with one small 3A coach: 6 GN berths, 1 TQ, one side lower sold as two RAC halves. */
function tinyRun(coaches = 1): number {
  const list = Array.from({ length: coaches }, (_, index) => ({
    code: `B${index + 1}`,
    cls: "3A" as const,
    berths: 8,
  }));
  return ensureRun(tx, "12951", nextDate(), { coaches: list }).id;
}

function book(
  runId: number,
  count: number,
  fromSeq = 0,
  toSeq = 5,
  holder: string = crypto.randomUUID(),
  prefs: string[] = [],
): Allocation[] {
  return allocate(tx, {
    runId,
    cls: "3A",
    quota: "GN",
    fromSeq,
    toSeq,
    passengers: Array.from({ length: count }, (_, index) => ({
      holder: `${holder}/${index + 1}`,
      berthPref: prefs[index] ?? "any",
    })),
  });
}

describe("availability()", () => {
  it("answers from capacity for a run nobody has booked, without creating it", () => {
    const date = nextDate();
    const answer = availability({
      train: "12951",
      date,
      cls: "3A",
      quota: "GN",
      fromSeq: 0,
      toSeq: 5,
    });
    expect(answer.kind).toBe("AVAILABLE");
    if (answer.kind === "AVAILABLE") expect(answer.count).toBeGreaterThan(400);
    expect(findRun("12951", date)).toBeNull();
  });

  it("a class the train does not carry is REGRET", () => {
    const answer = availability({
      train: "12951",
      date: nextDate(),
      cls: "SL",
      quota: "GN",
      fromSeq: 0,
      toSeq: 5,
    });
    expect(answer).toEqual({ kind: "REGRET" });
  });
});

describe("allocate(): CNF, RAC, WL", () => {
  it("fills confirmed berths, then RAC halves, then the waitlist", () => {
    const runId = tinyRun();
    const kinds = book(runId, 9).map((allocation) => allocation.kind);
    expect(kinds).toEqual(["CNF", "CNF", "CNF", "CNF", "CNF", "CNF", "RAC", "RAC", "WL"]);
    const run = findRun("12951", `2027-01-${String(day).padStart(2, "0")}`);
    expect(
      availability({
        train: "12951",
        date: run?.date ?? "",
        cls: "3A",
        quota: "GN",
        fromSeq: 0,
        toSeq: 5,
      }),
    ).toEqual({
      kind: "WL",
      position: 2,
    });
  });

  it("a berth sold to C is sold again from C", () => {
    const runId = tinyRun();
    expect(book(runId, 6, 0, 2).every((a) => a.kind === "CNF")).toBe(true);
    expect(book(runId, 6, 2, 5).every((a) => a.kind === "CNF")).toBe(true);
    expect(book(runId, 1, 1, 3)[0]?.kind).toBe("RAC");
  });

  it("honours a berth preference when one is free", () => {
    const runId = tinyRun();
    const [first] = book(runId, 1, 0, 5, crypto.randomUUID(), ["UB"]);
    expect(first).toMatchObject({ kind: "CNF", berthType: "UB" });
  });

  it("keeps a group in one coach when one coach can take them all", () => {
    const runId = tinyRun(3);
    book(runId, 4); // part-fills B1
    const group = book(runId, 3);
    const coaches = new Set(group.map((a) => (a.kind === "CNF" ? a.coach : "")));
    expect(coaches.size).toBe(1);
  });

  it("REGRET once the waitlist is full", () => {
    const runId = ensureRun(tx, "12951", nextDate(), {
      coaches: [{ code: "H1", cls: "1A", berths: 2 }],
    }).id;
    const results: string[] = [];
    for (let i = 0; i < 33; i++) {
      const [allocation] = allocate(tx, {
        runId,
        cls: "1A",
        quota: "GN",
        fromSeq: 0,
        toSeq: 5,
        passengers: [{ holder: `h${i}/1`, berthPref: "any" }],
      });
      results.push(allocation?.kind ?? "");
    }
    expect(results.filter((kind) => kind === "CNF")).toHaveLength(2);
    expect(results.filter((kind) => kind === "WL")).toHaveLength(30);
    expect(results.at(-1)).toBe("REGRET");
  });
});

describe("allocate(): never twice", () => {
  it("random overlapping bookings never share a berth on a segment", () => {
    const runId = tinyRun(2);
    const taken = new Map<string, Set<number>>();
    let seed = 7;
    const random = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let i = 0; i < 60; i++) {
      const from = random(5);
      const to = from + 1 + random(5 - from);
      for (const allocation of book(runId, 1 + random(2), from, to)) {
        if (allocation.kind !== "CNF") continue;
        const key = `${allocation.coach}/${allocation.berthNo}`;
        const segments = taken.get(key) ?? new Set<number>();
        for (let segment = from; segment < to; segment++) {
          expect(segments.has(segment)).toBe(false);
          segments.add(segment);
        }
        taken.set(key, segments);
      }
    }
  });

  it("releasing a holder frees its berths for the next booking", () => {
    const runId = tinyRun();
    const holder = "release-me";
    book(runId, 6, 0, 5, holder);
    expect(book(runId, 1, 0, 5)[0]?.kind).toBe("RAC");
    releaseBooking(tx, holder);
    expect(book(runId, 1, 0, 5)[0]?.kind).toBe("CNF");
  });
});
