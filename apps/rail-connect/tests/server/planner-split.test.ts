import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { ensureRun } from "../../server/domain/inventory.server";
import { splitOptions } from "../../server/domain/planner/split.server";
import { emptyMask, occupy } from "../../server/domain/segments";
import { db } from "../helpers/db";

const tx = db._db;

/**
 * 12951 (BCT 0, ST 1, BRC 2, RTM 3, KOTA 4, NDLS 5) with no berth free end to end, but every
 * berth free either before BRC or after it: changing seats at BRC is the way through.
 */
function splitAtBrc(date: string): void {
  const run = ensureRun(tx, "12951", date);
  const rows = tx
    .query("SELECT coach, berth_no AS berthNo, half FROM berths WHERE run = ? AND cls = '3A'")
    .all(run.id) as {
    coach: string;
    berthNo: number;
    half: number;
  }[];
  rows.forEach((row, index) => {
    const mask =
      row.half > 0
        ? occupy(emptyMask(5), 0, 5)
        : index % 2 === 0
          ? occupy(emptyMask(5), 0, 2)
          : occupy(emptyMask(5), 2, 5);
    tx.run(
      "UPDATE berths SET occupied = ? WHERE run = ? AND coach = ? AND berth_no = ? AND half = ?",
      [mask, run.id, row.coach, row.berthNo, row.half],
    );
  });
}

describe("splitOptions()", () => {
  it("offers the same train split at the halt where both legs have seats", () => {
    splitAtBrc("2027-10-01");
    const [option] = splitOptions("BCT", "NDLS", "2027-10-01", "3A", "GN");
    expect(option?.kind).toBe("split");
    expect(option?.legs.map((leg) => [leg.train, leg.fromCode, leg.toCode])).toEqual([
      ["12951", "BCT", "BRC"],
      ["12951", "BRC", "NDLS"],
    ]);
    expect(option?.legs.every((leg) => leg.seats.kind === "AVAILABLE")).toBe(true);
    expect(option?.legs[0]?.runDate).toBe(option?.legs[1]?.runDate);
    expect(option?.fare).toBe((option?.legs[0]?.fare ?? 0) + (option?.legs[1]?.fare ?? 0));
    expect(option?.departs).toBe(option?.legs[0]?.departs);
    expect(option?.arrives).toBe(option?.legs[1]?.arrives);
  });

  it("is not offered when the through journey has seats", () => {
    expect(splitOptions("BCT", "NDLS", "2027-10-02", "3A", "GN")).toEqual([]);
  });

  it("is not offered for a class the train does not carry", () => {
    splitAtBrc("2027-10-03");
    expect(splitOptions("BCT", "NDLS", "2027-10-03", "SL", "GN")).toEqual([]);
  });
});
