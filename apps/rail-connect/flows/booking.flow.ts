// One booking (one PNR) from seats held to booked, or to lapsed when nobody pays.
//
// new --hold--> held --pay--> paying --paid--> booked (CNF, RAC or WL per passenger)
//               held --10m--> lapsed      paying --10m--> lapsed (the hold: 10 minutes)
//                                         paying --payment_failed--> failed
//
// Seats are allocated inside the hold step's transaction and released inside the step that
// ends the booking, so berths and the booking's state can never disagree. db.write runs at
// commit, so what it allocates lives in the bookings and passengers tables, not in the run's
// data (docs/gaps.md). Payment events come from flows/payment.flow.ts, once each by event id.
import type { Database } from "bun:sqlite";

import { flow, ignore } from "@fast/core/flow";
import { z } from "zod";

import type { ClassCode, QuotaCode } from "../configs/rail.config";
import db from "../db";
import {
  allocate,
  availability,
  describe,
  ensureRun,
  promote,
  type Promotion,
  releaseBooking,
  releaseHolders,
} from "../server/domain/inventory.server";
import { refundFor } from "../server/domain/refunds";
import { startRefund } from "./refund.flow";

const Passenger = z.object({
  name: z.string(),
  age: z.number(),
  gender: z.enum(["M", "F", "T"]),
  berthPref: z.string(),
});

const BookingSchema = z.object({
  pnr: z.string(),
  userId: z.number(),
  train: z.string(),
  runDate: z.string(),
  journeyDate: z.string(),
  fromSeq: z.number(),
  toSeq: z.number(),
  fromCode: z.string(),
  toCode: z.string(),
  cls: z.string(),
  quota: z.string(),
  fare: z.number(),
  passengers: z.array(Passenger),
  intent: z.string().optional(),
  /** When the train leaves the boarding station, epoch ms: cancellation rules count from it. */
  departsAt: z.number().optional(),
  /** Set when this booking is one leg of a planned trip paid for at once. */
  tripId: z.string().optional(),
  /** Passenger numbers (1-based) already cancelled. */
  cancelled: z.array(z.number()).default([]),
});

export type BookingData = z.input<typeof BookingSchema>;

/** The booking's headline status from its passengers': any waitlisted makes it waitlisted. */
function overall(statuses: readonly string[]): "CONFIRMED" | "RAC" | "WAITLISTED" {
  if (statuses.some((status) => status.startsWith("WL"))) return "WAITLISTED";
  if (statuses.some((status) => status.startsWith("RAC"))) return "RAC";
  return "CONFIRMED";
}

function setStatus(tx: Database, pnr: string, status: string): void {
  tx.run("UPDATE bookings SET status = ? WHERE pnr = ?", [status, pnr]);
}

/**
 * A paid booking's headline from its passengers' current statuses, ignoring the cancelled:
 * promotions and partial cancellations change it. Holds and ended bookings keep theirs.
 */
function refreshStatus(tx: Database, pnr: string): void {
  const booking = tx.query("SELECT status FROM bookings WHERE pnr = ?").get(pnr) as {
    status: string;
  } | null;
  if (booking === null || !["CONFIRMED", "RAC", "WAITLISTED"].includes(booking.status)) return;
  const live = (
    tx.query("SELECT current_status AS status FROM passengers WHERE pnr = ?").all(pnr) as {
      status: string;
    }[]
  )
    .map((row) => row.status)
    .filter((status) => !status.startsWith("CAN"));
  setStatus(tx, pnr, live.length === 0 ? "CANCELLED" : overall(live));
}

/** Writes promoted passengers' new statuses (holders are "<pnr>/<seq>"). */
export function applyPromotions(tx: Database, changes: readonly Promotion[]): void {
  const update = tx.prepare("UPDATE passengers SET current_status = ? WHERE pnr = ? AND seq = ?");
  const changed = new Set<string>();
  for (const change of changes) {
    const [pnr, seq] = change.holder.split("/");
    if (pnr === undefined) continue;
    update.run(change.to, pnr, Number(seq));
    changed.add(pnr);
  }
  const note = tx.prepare("INSERT INTO booking_updates (pnr) VALUES (?)");
  for (const pnr of changed) {
    refreshStatus(tx, pnr);
    note.run(pnr);
  }
}

/** Tells every booking a step promoted, so its open page refreshes; each note is sent once. */
async function announcePromotions(): Promise<void> {
  const notes = db._db.query("SELECT id, pnr FROM booking_updates ORDER BY id").all() as {
    id: number;
    pnr: string;
  }[];
  for (const note of notes) {
    await booking.send({ pnr: note.pnr }, "promoted", undefined, {
      eventId: `promoted:${note.id}`,
    });
    db._db.run("DELETE FROM booking_updates WHERE id = ?", [note.id]);
  }
}

/** Frees a booking's places and hands them on to whoever was waiting for them. */
function releaseSeats(tx: Database, pnr: string, status: string): void {
  const booking = tx
    .query("SELECT run_date AS runDate, train, cls, quota FROM bookings WHERE pnr = ?")
    .get(pnr) as {
    runDate: string;
    train: string;
    cls: ClassCode;
    quota: QuotaCode;
  } | null;
  releaseBooking(tx, pnr);
  setStatus(tx, pnr, status);
  if (booking === null) return;
  const run = tx
    .query("SELECT id FROM runs WHERE train = ? AND date = ?")
    .get(booking.train, booking.runDate) as {
    id: number;
  } | null;
  if (run !== null) applyPromotions(tx, promote(tx, run.id, booking.cls, booking.quota));
}

/** Writes the booking and its passengers with the places allocated inside this transaction. */
function holdSeats(tx: Database, data: z.output<typeof BookingSchema>): void {
  const run = ensureRun(tx, data.train, data.runDate);
  const allocations = allocate(tx, {
    runId: run.id,
    cls: data.cls as ClassCode,
    quota: data.quota as QuotaCode,
    fromSeq: data.fromSeq,
    toSeq: data.toSeq,
    passengers: data.passengers.map((passenger, index) => ({
      holder: `${data.pnr}/${index + 1}`,
      berthPref: passenger.berthPref,
    })),
  });
  // The pre-check passed but a parallel booking took the last places: the throw rolls the
  // whole step back, allocations included.
  if (allocations.some((allocation) => allocation.kind === "REGRET")) throw new Error("REGRET");
  // Written with the booking so a trip's legs are found together.
  const tripId = data.tripId ?? null;
  tx.run(
    `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at, trip_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'HELD', ?, ?)`,
    [
      data.pnr,
      data.userId,
      data.train,
      data.runDate,
      data.journeyDate,
      data.fromCode,
      data.toCode,
      data.fromSeq,
      data.toSeq,
      data.cls,
      data.quota,
      data.fare,
      Date.now(),
      tripId,
    ],
  );
  const insert = tx.prepare(
    `INSERT INTO passengers (pnr, seq, name, age, gender, berth_pref, booking_status, current_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  data.passengers.forEach((passenger, index) => {
    const status = describe(allocations[index] ?? { kind: "REGRET" });
    insert.run(
      data.pnr,
      index + 1,
      passenger.name,
      passenger.age,
      passenger.gender,
      passenger.berthPref,
      status,
      status,
    );
  });
}

function settlePaid(tx: Database, pnr: string): void {
  // Statuses as they are now: a promotion may have moved them while the passenger paid.
  setStatus(tx, pnr, "CONFIRMED");
  refreshStatus(tx, pnr);
}

const PaidInput = z.object({ intent: z.string() });

const CancelInput = z.object({
  passengers: z.array(z.number().int().min(1).max(6)).min(1).max(6),
});

/**
 * Cancels the given passengers inside the step: frees their places, promotes whoever was
 * waiting, marks them CAN and records one refund for them all.
 */
function cancelPassengers(
  tx: Database,
  data: z.output<typeof BookingSchema>,
  seqs: readonly number[],
  refundId: string,
  now: number,
  everyone: boolean,
): void {
  const run = tx
    .query("SELECT id, status FROM runs WHERE train = ? AND date = ?")
    .get(data.train, data.runDate) as {
    id: number;
    status: string;
  } | null;
  const perPassenger = Math.floor(data.fare / data.passengers.length);
  let total = 0;
  const reasons = new Set<string>();
  const live: number[] = [];
  for (const seq of seqs) {
    const row = tx
      .query("SELECT current_status AS status FROM passengers WHERE pnr = ? AND seq = ?")
      .get(data.pnr, seq) as {
      status: string;
    } | null;
    // The database decides, not the run's memory: the chart may have dropped them already.
    if (row === null || row.status.startsWith("CAN")) continue;
    live.push(seq);
    const status = row?.status.startsWith("CNF")
      ? "CNF"
      : row?.status.startsWith("RAC")
        ? "RAC"
        : "WL";
    const result = refundFor({
      status,
      cls: data.cls as ClassCode,
      quota: data.quota as QuotaCode,
      farePaid: perPassenger,
      departsAt: data.departsAt ?? now,
      now,
      charted: run?.status === "charted",
    });
    total += result.refund;
    reasons.add(result.reason);
    tx.run("UPDATE passengers SET current_status = 'CAN' WHERE pnr = ? AND seq = ?", [
      data.pnr,
      seq,
    ]);
  }
  if (run !== null) {
    releaseHolders(
      tx,
      run.id,
      live.map((seq) => `${data.pnr}/${seq}`),
    );
    applyPromotions(tx, promote(tx, run.id, data.cls as ClassCode, data.quota as QuotaCode));
  }
  if (live.length > 0) {
    tx.run(
      "INSERT INTO refunds (id, pnr, intent, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [refundId, data.pnr, data.intent ?? null, total, [...reasons].join("; "), now],
    );
  }
  if (everyone) setStatus(tx, data.pnr, "CANCELLED");
  else refreshStatus(tx, data.pnr);
}

export const booking = flow("booking", {
  data: BookingSchema,
  per: ({ pnr }: { pnr: string }) => pnr,
  effects: {
    // The cancel step recorded the refund row; this starts its run once, however often it retries.
    requestRefund: ({ refundId }: { refundId: string }) => startRefund(refundId),
    announce: () => announcePromotions(),
  },
  from: "server",
  initial: "new",
  external: ["paid", "payment_failed"],
  // Only the passenger who booked (or a signed-in operator later, M6) may open it.
  access: ({ data, session }) => (session as { userId?: number } | null)?.userId === data.userId,
  view: ({ data, state }) => ({
    pnr: data.pnr,
    state,
    intent: data.intent ?? null,
  }),

  states: {
    new: {
      on: {
        hold: {
          handle({ data, db, to, fail }) {
            const now = availability({
              train: data.train,
              date: data.runDate,
              cls: data.cls as ClassCode,
              quota: data.quota as QuotaCode,
              fromSeq: data.fromSeq,
              toSeq: data.toSeq,
            });
            if (now.kind === "REGRET") {
              return fail({ passengers: "No seats or waitlist places are left for this class." });
            }
            db.write((tx) => holdSeats(tx, data));
            return to("held");
          },
        },
        paid: ignore,
        payment_failed: ignore,
      },
    },

    held: {
      title: "Seats held",
      after: { "10m": "lapsed" },
      on: {
        pay: {
          input: PaidInput,
          handle({ input, data, db, to }) {
            db.write((tx) => {
              tx.run("UPDATE bookings SET status = 'PAYING', payment_intent = ? WHERE pnr = ?", [
                input.intent,
                data.pnr,
              ]);
            });
            return to("paying", { intent: input.intent });
          },
        },
        cancel: { from: "page", handle: "abandoned" },
        // Another leg of the same trip could not be held: let this one go at once.
        release: "abandoned",
        // The chart dropped waitlisted passengers of an unpaid booking: it cannot go on.
        dropped: "lapsed",
        paid: ignore,
        payment_failed: ignore,
      },
    },

    paying: {
      title: "Waiting for payment",
      after: { "10m": "lapsed" },
      on: {
        dropped: "lapsed",
        paid: {
          input: PaidInput,
          handle({ input, data, db, to, ignore: skip }) {
            if (input.intent !== data.intent) return skip();
            db.write((tx) => settlePaid(tx, data.pnr));
            return to("booked");
          },
        },
        payment_failed: {
          input: PaidInput,
          handle({ input, data, to, ignore: skip }) {
            if (input.intent !== data.intent) return skip();
            return to("failed");
          },
        },
      },
    },

    booked: {
      title: "Booked",
      on: {
        cancel: {
          from: "page",
          input: CancelInput,
          handle({ input, data, db, to, fail, effect }) {
            const wanted = [...new Set(input.passengers)].sort((a, b) => a - b);
            const unknown = wanted.some(
              (seq) => seq > data.passengers.length || data.cancelled.includes(seq),
            );
            if (unknown)
              return fail({ passengers: "Choose passengers who are still on this booking." });
            const cancelled = [...data.cancelled, ...wanted].sort((a, b) => a - b);
            const everyone = cancelled.length === data.passengers.length;
            const refundId = `rf-${data.pnr}-${wanted.join("-")}`;
            // Handlers get no engine clock (docs/gaps.md), so the cancellation is timed here.
            const now = Date.now();
            db.write((tx) => cancelPassengers(tx, data, wanted, refundId, now, everyone));
            effect("requestRefund", { refundId });
            effect("announce", {});
            return everyone ? to("cancelled", { cancelled }) : to("booked", { cancelled });
          },
        },
        // The chart dropped these waitlisted passengers (server/domain/charting.server.ts did
        // the writes); the run only learns they are gone.
        dropped: {
          input: CancelInput,
          handle({ input, data, to }) {
            const cancelled = [...new Set([...data.cancelled, ...input.passengers])].sort(
              (a, b) => a - b,
            );
            return cancelled.length >= data.passengers.length
              ? to("cancelled", { cancelled })
              : to("booked", { cancelled });
          },
        },
        // Someone else's cancellation moved these passengers up: a step, so open pages refresh.
        promoted: { handle: ({ to }) => to("booked") },
        paid: ignore,
        payment_failed: ignore,
      },
    },
    cancelled: { final: true, title: "Booking cancelled" },

    lapsed: {
      final: true,
      title: "Booking lapsed",
      enter({ data, db, effect }) {
        db.write((tx) => releaseSeats(tx, data.pnr, "LAPSED"));
        effect("announce", {});
      },
    },
    failed: {
      final: true,
      title: "Payment failed",
      enter({ data, db, effect }) {
        db.write((tx) => releaseSeats(tx, data.pnr, "FAILED"));
        effect("announce", {});
      },
    },
    abandoned: {
      final: true,
      title: "Booking cancelled",
      enter({ data, db, effect }) {
        db.write((tx) => releaseSeats(tx, data.pnr, "ABANDONED"));
        effect("announce", {});
      },
    },
  },
});
