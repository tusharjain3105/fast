import "../helpers/db";
import { describe, expect, it } from "bun:test";

import {
  allocate,
  ensureRun,
  promote,
  releaseHolders,
  statusOf,
} from "../../server/domain/inventory.server";
import { db } from "../helpers/db";

const tx = db._db;
let day = 0;

/** One 3A coach of 8: 6 GN berths, 1 TQ, and a side lower sold as two RAC halves. */
function tinyRun(): number {
  day++;
  return ensureRun(tx, "12951", `2027-07-${String(day).padStart(2, "0")}`, {
    coaches: [{ code: "B1", cls: "3A", berths: 8 }],
  }).id;
}

function book(runId: number, holders: string[], fromSeq = 0, toSeq = 5): string[] {
  return allocate(tx, {
    runId,
    cls: "3A",
    quota: "GN",
    fromSeq,
    toSeq,
    passengers: holders.map((holder) => ({ holder, berthPref: "any" })),
  }).map((allocation) => allocation.kind);
}

describe("promote()", () => {
  it("a cancelled CNF berth goes to RAC 1, and RAC 1's half to WL 1", () => {
    const runId = tinyRun();
    book(runId, ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6"]);
    expect(book(runId, ["r/1", "r/2", "w/1", "w/2"])).toEqual(["RAC", "RAC", "WL", "WL"]);
    releaseHolders(tx, runId, ["a/3"]);
    const changes = promote(tx, runId, "3A", "GN");
    expect(changes.map((change) => change.holder).sort()).toEqual(["r/1", "r/2", "w/1", "w/2"]);
    expect(statusOf(tx, runId, "r/1")).toMatch(/^CNF\/B1\/\d+/);
    expect(statusOf(tx, runId, "r/2")).toMatch(/^RAC 1\//);
    expect(statusOf(tx, runId, "w/1")).toMatch(/^RAC 2\//);
    expect(statusOf(tx, runId, "w/2")).toBe("WL 1");
  });

  it("a berth freed for part of the journey does not promote someone travelling further", () => {
    const runId = tinyRun();
    book(runId, ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6"], 0, 2);
    book(runId, ["b/1", "b/2", "b/3", "b/4", "b/5", "b/6"], 2, 5);
    book(runId, ["r/1", "r/2"], 0, 5);
    expect(book(runId, ["w/1"], 0, 5)).toEqual(["WL"]);
    releaseHolders(tx, runId, ["a/1"]);
    promote(tx, runId, "3A", "GN");
    // a/1's berth is free only on segments 0-1; r/1 and w/1 travel 0-5.
    expect(statusOf(tx, runId, "r/1")).toMatch(/^RAC 1\//);
    expect(statusOf(tx, runId, "w/1")).toBe("WL 1");
  });

  it("waitlist numbers close up when someone ahead leaves", () => {
    const runId = tinyRun();
    book(runId, ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6", "r/1", "r/2"]);
    book(runId, ["w/1", "w/2", "w/3"]);
    releaseHolders(tx, runId, ["w/1"]);
    const changes = promote(tx, runId, "3A", "GN");
    expect(statusOf(tx, runId, "w/2")).toBe("WL 1");
    expect(statusOf(tx, runId, "w/3")).toBe("WL 2");
    expect(changes.map((change) => [change.holder, change.from, change.to])).toEqual([
      ["w/2", "WL 2", "WL 1"],
      ["w/3", "WL 3", "WL 2"],
    ]);
  });
});
