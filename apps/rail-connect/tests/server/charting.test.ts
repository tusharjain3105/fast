import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { chartDueRuns, chartRun } from "../../server/domain/charting.server";
import { allocate, ensureRun } from "../../server/domain/inventory.server";
import { db } from "../helpers/db";

const tx = db._db;
let day = 0;

/** A run of one 3A coach (6 GN berths, 2 RAC halves) with 6 + 2 + 2 passengers booked. */
function fullRun(lastStatus = "CONFIRMED"): {
  runId: number;
  chartsAt: number;
  waitlisted: string;
} {
  day++;
  const date = `2027-09-${String(day).padStart(2, "0")}`;
  const run = ensureRun(tx, "12951", date, { coaches: [{ code: "B1", cls: "3A", berths: 8 }] });
  const pnr = (n: number): string => String(8_000_000_000 + day * 100 + n);
  const book = (bookingPnr: string, count: number, status = "CONFIRMED"): void => {
    tx.run(
      `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at)
       VALUES (?, 1, '12951', ?, ?, 'BCT', 'NDLS', 0, 5, '3A', 'GN', ?, ?, 0)`,
      [bookingPnr, date, date, 224_500 * count, status],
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
  book(pnr(3), 2, lastStatus);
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

describe("chartDueRuns(): hand-off and closing", () => {
  it("records who was dropped in an outbox, inside the charting transaction", () => {
    const { runId, chartsAt, waitlisted } = fullRun();
    chartDueRuns(chartsAt);
    const notes = tx.query("SELECT pnr, passengers FROM chart_drops WHERE run = ?").all(runId) as {
      pnr: string;
      passengers: string;
    }[];
    expect(notes).toEqual([{ pnr: waitlisted, passengers: "[1,2]" }]);
  });

  it("an unpaid booking's dropped passengers get no refund", () => {
    const { chartsAt, waitlisted } = fullRun("PAYING");
    chartDueRuns(chartsAt);
    const refunds = tx.query("SELECT count(*) AS n FROM refunds WHERE pnr = ?").get(waitlisted) as {
      n: number;
    };
    expect(refunds.n).toBe(0);
    const statuses = tx
      .query("SELECT current_status AS s FROM passengers WHERE pnr = ?")
      .all(waitlisted) as { s: string }[];
    expect(statuses.every((row) => row.s === "CAN/WL")).toBe(true);
  });

  it("a charted run takes no more bookings", async () => {
    const { availability } = await import("../../server/domain/inventory.server");
    const { chartsAt } = fullRun();
    chartDueRuns(chartsAt);
    const date = `2027-09-${String(day).padStart(2, "0")}`;
    expect(
      availability({ train: "12951", date, cls: "3A", quota: "GN", fromSeq: 0, toSeq: 5 }),
    ).toEqual({ kind: "REGRET" });
  });

  it("refund rows left requested by a failed hand-off are found again", async () => {
    const { requestedRefunds } = await import("../../server/domain/charting.server");
    tx.run(
      "INSERT INTO refunds (id, pnr, intent, amount, reason, status, created_at) VALUES ('rf-stuck', '1', 'pi', 100, 'x', 'requested', 0)",
    );
    expect(requestedRefunds(120_000)).toContain("rf-stuck");
  });
});

describe("chartRun()", () => {
  it("charts on a staff member's word, audits it once, and is a no-op the second time", () => {
    const { runId } = fullRun();
    expect(chartRun(runId, 2, tx)).not.toBeNull();
    expect(chartRun(runId, 2, tx)).toBeNull();
    const rows = tx
      .query("SELECT actor, action FROM audit_log WHERE entity = 'run' AND entity_id = ?")
      .all(String(runId));
    expect(rows).toEqual([{ actor: 2, action: "run.chart" }]);
  });
});
