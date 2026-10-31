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
import {
  allocate,
  describe,
  availability,
  ensureRun,
  promote,
  type Promotion,
  releaseBooking,
} from "../server/domain/inventory.server";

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

/** Writes promoted passengers' new statuses (holders are "<pnr>/<seq>"). */
export function applyPromotions(tx: Database, changes: readonly Promotion[]): void {
  const update = tx.prepare("UPDATE passengers SET current_status = ? WHERE pnr = ? AND seq = ?");
  for (const change of changes) {
    const [pnr, seq] = change.holder.split("/");
    update.run(change.to, pnr ?? "", Number(seq));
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
  tx.run(
    `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'HELD', ?)`,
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
  const rows = tx
    .query("SELECT booking_status AS status FROM passengers WHERE pnr = ?")
    .all(pnr) as { status: string }[];
  setStatus(tx, pnr, overall(rows.map((row) => row.status)));
}

const PaidInput = z.object({ intent: z.string() });

export const booking = flow("booking", {
  data: BookingSchema,
  per: ({ pnr }: { pnr: string }) => pnr,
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
        paid: ignore,
        payment_failed: ignore,
      },
    },

    paying: {
      title: "Waiting for payment",
      after: { "10m": "lapsed" },
      on: {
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

    booked: { title: "Booked", on: { paid: ignore, payment_failed: ignore } },

    lapsed: {
      final: true,
      title: "Booking lapsed",
      enter: ({ data, db }) => db.write((tx) => releaseSeats(tx, data.pnr, "LAPSED")),
    },
    failed: {
      final: true,
      title: "Payment failed",
      enter: ({ data, db }) => db.write((tx) => releaseSeats(tx, data.pnr, "FAILED")),
    },
    abandoned: {
      final: true,
      title: "Booking cancelled",
      enter: ({ data, db }) => db.write((tx) => releaseSeats(tx, data.pnr, "ABANDONED")),
    },
  },
});
