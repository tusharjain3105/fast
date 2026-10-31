// Chart preparation, 4 hours before a train leaves its origin: the run takes no more bookings,
// and whoever is still waitlisted is dropped, with a refund of the fare less clerkage when the
// booking was paid for.
import type { Database } from "bun:sqlite";

import { railConfig } from "../../configs/rail.config";
import db from "../../db";
import { audit } from "../admin/audit.server";
import { releaseHolders } from "./inventory.server";

export interface Dropped {
  pnr: string;
  /** Passenger numbers dropped from this booking. */
  passengers: number[];
  /** The refund row written for them; "" when the booking was not paid for. */
  refundId: string;
}

export interface Charted {
  runId: number;
  dropped: Dropped[];
}

const PAID = ["CONFIRMED", "RAC", "WAITLISTED"];

function chartOne(database: Database, runId: number, actor?: number): Charted | null {
  return database
    .transaction((): Charted | null => {
      // Checked again inside the write lock: two ticks can find the same due run.
      const run = database.query("SELECT status FROM runs WHERE id = ?").get(runId) as {
        status: string;
      } | null;
      if (run?.status !== "scheduled") return null;
      database.run("UPDATE runs SET status = 'charted' WHERE id = ?", [runId]);
      if (actor !== undefined) {
        audit(database, {
          actor,
          action: "run.chart",
          entity: "run",
          entityId: String(runId),
          before: { status: "scheduled" },
          after: { status: "charted" },
        });
      }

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

      const mark = database.prepare(
        "UPDATE passengers SET current_status = 'CAN/WL' WHERE pnr = ? AND seq = ?",
      );
      // The booking runs hear about it from this outbox, so a failed hand-off is retried.
      const note = database.prepare(
        "INSERT INTO chart_drops (run, pnr, passengers) VALUES (?, ?, ?)",
      );
      const dropped: Dropped[] = [];
      for (const [pnr, seqs] of byBooking) {
        const booking = database
          .query(
            "SELECT fare_paise AS fare, payment_intent AS intent, status FROM bookings WHERE pnr = ?",
          )
          .get(pnr) as { fare: number; intent: string | null; status: string } | null;
        for (const seq of seqs) mark.run(pnr, seq);
        note.run(runId, pnr, JSON.stringify(seqs));

        // A booking still held or paying has paid nothing: its run lapses when told, and money
        // that arrives later is refunded by the payment flow.
        let refundId = "";
        if (booking !== null && PAID.includes(booking.status)) {
          const count = (
            database.query("SELECT count(*) AS n FROM passengers WHERE pnr = ?").get(pnr) as {
              n: number;
            }
          ).n;
          const perPassenger = Math.floor(booking.fare / Math.max(1, count));
          refundId = `rf-${pnr}-chart`;
          database.run(
            "INSERT OR IGNORE INTO refunds (id, pnr, intent, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            [
              refundId,
              pnr,
              booking.intent,
              seqs.length * Math.max(0, perPassenger - railConfig.cancellation.clerkage),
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
        }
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

/** Refund rows still `requested` a minute after they were written: a hand-off that failed. */
export function requestedRefunds(now: number, database: Database = db._db): string[] {
  return (
    database
      .query("SELECT id FROM refunds WHERE status = 'requested' AND created_at <= ?")
      .all(now - 60_000) as { id: string }[]
  ).map((row) => row.id);
}

export interface ChartDrop {
  id: number;
  run: number;
  pnr: string;
  passengers: number[];
}

export function pendingDrops(database: Database = db._db): ChartDrop[] {
  return (
    database.query("SELECT id, run, pnr, passengers FROM chart_drops ORDER BY id").all() as {
      id: number;
      run: number;
      pnr: string;
      passengers: string;
    }[]
  ).map((row) => ({ ...row, passengers: JSON.parse(row.passengers) as number[] }));
}

export function dropDelivered(id: number, database: Database = db._db): void {
  database.run("DELETE FROM chart_drops WHERE id = ?", [id]);
}

/** Charts one run now, on a staff member's word; null when it was already charted. */
export function chartRun(
  runId: number,
  actor: number,
  database: Database = db._db,
): Charted | null {
  return chartOne(database, runId, actor);
}
