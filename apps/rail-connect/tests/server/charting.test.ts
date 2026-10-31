import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { chartDueRuns } from "../../server/domain/charting.server";
import { allocate, ensureRun } from "../../server/domain/inventory.server";
import { db } from "../helpers/db";

const tx = db._db;
let day = 0;

/** A run of one 3A coach (6 GN berths, 2 RAC halves) with 6 + 2 + 2 passengers booked. */
function fullRun(): { runId: number; chartsAt: number; waitlisted: string } {
  day++;
  const date = `2027-09-${String(day).padStart(2, "0")}`;
  const run = ensureRun(tx, "12951", date, { coaches: [{ code: "B1", cls: "3A", berths: 8 }] });
  const pnr = (n: number): string => String(8_000_000_000 + day * 100 + n);
  const book = (bookingPnr: string, count: number): void => {
    tx.run(
      `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at)
       VALUES (?, 1, '12951', ?, ?, 'BCT', 'NDLS', 0, 5, '3A', 'GN', ?, 'CONFIRMED', 0)`,
      [bookingPnr, date, date, 224_500 * count],
    );
    const allocations = allocate(tx, {
      runId: run.id,
      cls: "3A",
      quota: "GN",
      fromSeq: 0,
      toSeq: 5,
      passengers: Array.from({ length: count }, (_, i) => ({
        holder: `${bookingPnr}/${i + 1}`,
        berthPref: "any",
      })),
    });
    allocations.forEach((allocation, i) => {
      const status = allocation.kind === "WL" ? `WL ${allocation.position}` : allocation.kind;
      tx.run(
        "INSERT INTO passengers (pnr, seq, name, age, gender, berth_pref, booking_status, current_status) VALUES (?, ?, 'X', 30, 'F', 'any', ?, ?)",
        [bookingPnr, i + 1, status, status],
      );
    });
  };
  book(pnr(1), 6);
  book(pnr(2), 2);
  book(pnr(3), 2);
  return { runId: run.id, chartsAt: run.chartsAt, waitlisted: pnr(3) };
}

describe("chartDueRuns()", () => {
  it("charts a run once its time comes, and only once", () => {
    const { runId, chartsAt } = fullRun();
    expect(chartDueRuns(chartsAt - 1).some((charted) => charted.runId === runId)).toBe(false);
    expect(chartDueRuns(chartsAt).some((charted) => charted.runId === runId)).toBe(true);
    expect(chartDueRuns(chartsAt + 60_000).some((charted) => charted.runId === runId)).toBe(false);
    const run = tx.query("SELECT status FROM runs WHERE id = ?").get(runId) as { status: string };
    expect(run.status).toBe("charted");
  });

  it("drops whoever is still waitlisted, with a refund of the fare less clerkage", () => {
    const { runId, chartsAt, waitlisted } = fullRun();
    const charted = chartDueRuns(chartsAt).find((entry) => entry.runId === runId);
    expect(charted?.dropped).toEqual([
      { pnr: waitlisted, passengers: [1, 2], refundId: `rf-${waitlisted}-chart` },
    ]);
    const statuses = tx
      .query("SELECT current_status AS s FROM passengers WHERE pnr = ?")
      .all(waitlisted) as { s: string }[];
    expect(statuses.map((row) => row.s)).toEqual(["CAN/WL", "CAN/WL"]);
    const refund = tx
      .query("SELECT amount FROM refunds WHERE id = ?")
      .get(`rf-${waitlisted}-chart`) as { amount: number };
    expect(refund.amount).toBe(2 * (224_500 - 6_000));
    const booking = tx.query("SELECT status FROM bookings WHERE pnr = ?").get(waitlisted) as {
      status: string;
    };
    expect(booking.status).toBe("CANCELLED");
    const left = tx
      .query("SELECT count(*) AS n FROM allocations WHERE run = ? AND kind = 'WL'")
      .get(runId) as { n: number };
    expect(left.n).toBe(0);
  });
});
