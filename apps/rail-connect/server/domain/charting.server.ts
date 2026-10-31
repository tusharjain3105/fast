// Chart preparation, 4 hours before a train leaves its origin: the run is closed to changes of
// berth, and whoever is still waitlisted is dropped with a refund of the fare less clerkage.
import type { Database } from "bun:sqlite";

import { railConfig } from "../../configs/rail.config";
import db from "../../db";
import { releaseHolders } from "./inventory.server";

export interface Dropped {
  pnr: string;
  /** Passenger numbers dropped from this booking. */
  passengers: number[];
  refundId: string;
}

export interface Charted {
  runId: number;
  dropped: Dropped[];
}

function chartOne(database: Database, runId: number): Charted | null {
  return database
    .transaction((): Charted | null => {
      // Checked again inside the write lock: two ticks can find the same due run.
      const run = database.query("SELECT status FROM runs WHERE id = ?").get(runId) as {
        status: string;
      } | null;
      if (run?.status !== "scheduled") return null;
      database.run("UPDATE runs SET status = 'charted' WHERE id = ?", [runId]);

      const waiting = database
        .query("SELECT holder FROM allocations WHERE run = ? AND kind = 'WL' ORDER BY id")
        .all(runId) as { holder: string }[];
      const byBooking = new Map<string, number[]>();
      for (const { holder } of waiting) {
        const [pnr, seq] = holder.split("/");
        if (pnr === undefined || seq === undefined) continue;
        byBooking.set(pnr, [...(byBooking.get(pnr) ?? []), Number(seq)]);
      }
      releaseHolders(
        database,
        runId,
        waiting.map((row) => row.holder),
      );

      const dropped: Dropped[] = [];
      for (const [pnr, seqs] of byBooking) {
        const booking = database
          .query("SELECT fare_paise AS fare, payment_intent AS intent FROM bookings WHERE pnr = ?")
          .get(pnr) as { fare: number; intent: string | null } | null;
        const count = (
          database.query("SELECT count(*) AS n FROM passengers WHERE pnr = ?").get(pnr) as {
            n: number;
          }
        ).n;
        const perPassenger = Math.floor((booking?.fare ?? 0) / Math.max(1, count));
        const refundId = `rf-${pnr}-chart`;
        const amount = seqs.length * Math.max(0, perPassenger - railConfig.cancellation.clerkage);
        const mark = database.prepare(
          "UPDATE passengers SET current_status = 'CAN/WL' WHERE pnr = ? AND seq = ?",
        );
        for (const seq of seqs) mark.run(pnr, seq);
        database.run(
          "INSERT OR IGNORE INTO refunds (id, pnr, intent, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          [
            refundId,
            pnr,
            booking?.intent ?? null,
            amount,
            "Waitlisted when the chart was prepared",
            Date.now(),
          ],
        );
        const left = database
          .query(
            "SELECT count(*) AS n FROM passengers WHERE pnr = ? AND current_status NOT LIKE 'CAN%'",
          )
          .get(pnr) as { n: number };
        if (left.n === 0)
          database.run("UPDATE bookings SET status = 'CANCELLED' WHERE pnr = ?", [pnr]);
        dropped.push({ pnr, passengers: seqs, refundId });
      }
      return { runId, dropped };
    })
    .immediate();
}

/** Charts every run whose chart time has come; answers what each charting dropped. */
export function chartDueRuns(now: number, database: Database = db._db): Charted[] {
  const due = database
    .query("SELECT id FROM runs WHERE status = 'scheduled' AND charts_at <= ? ORDER BY charts_at")
    .all(now) as { id: number }[];
  return due
    .map((run) => chartOne(database, run.id))
    .filter((charted): charted is Charted => charted !== null);
}
