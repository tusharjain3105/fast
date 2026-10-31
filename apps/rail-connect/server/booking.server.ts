import { error } from "@fast/core";
import { rpc } from "@fast/core/server";
import { z } from "zod";

import {
  type ClassCode as ClassCodeType,
  type QuotaCode as QuotaCodeType,
  railConfig,
} from "../configs/rail.config";
import db from "../db";
import { booking } from "../flows/booking.flow";
import { payment } from "../flows/payment.flow";
import { payments } from "./adapters/payments/index.server";
import { currentUser } from "./auth/session.server";
import { addDays, boardingTime, todayInIndia, validateJourneyDate } from "./domain/dates";
import { fareFor } from "./domain/fares";
import { checkTrip } from "./domain/planner/trip-check.server";
import { refundFor } from "./domain/refunds";
import { trainsBetween } from "./domain/search.server";
import { bookingWindow } from "./domain/tatkal";

const ClassCode = z.enum(["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"]);
const QuotaCode = z.enum(["GN", "TQ", "PT", "LD", "SS"]);
const BerthPref = z.enum(["any", "LB", "MB", "UB", "SL", "SU", "WS", "MS", "AS"]);

export const PassengerInput = z.object({
  name: z.string().trim().min(2, "Enter the name as on the ID.").max(60),
  age: z.coerce
    .number()
    .int()
    .min(1, "Enter an age from 1 to 120.")
    .max(120, "Enter an age from 1 to 120."),
  gender: z.enum(["M", "F", "T"]),
  berthPref: BerthPref.default("any"),
});

export const HoldInput = z.object({
  train: z.string().regex(/^\d{4,5}$/),
  date: z.string(),
  from: z.string().min(1).max(8),
  to: z.string().min(1).max(8),
  cls: ClassCode,
  quota: QuotaCode,
  passengers: z.array(PassengerInput).min(1).max(railConfig.maxPassengers),
});

/** Bookings one passenger may hold unpaid at once: enough to compare, too few to hoard. */
export const MAX_ACTIVE_HOLDS = 2;
/** Unpaid tickets in all, a trip's legs included: a three-leg trip fits, hoarding does not. */
export const MAX_UNPAID_TICKETS = 3;

export function activeHolds(userId: number): number {
  const { n } = db._db
    .query("SELECT count(*) AS n FROM bookings WHERE user_id = ? AND status IN ('HELD', 'PAYING')")
    .get(userId) as { n: number };
  return n;
}

function newPnr(): string {
  for (;;) {
    const pnr = String(1_000_000_000 + Math.floor(Math.random() * 9_000_000_000));
    if (db._db.query("SELECT 1 FROM bookings WHERE pnr = ?").get(pnr) === null) return pnr;
  }
}

/** Holds seats for a signed-in passenger and opens a payment: answers where to pay. */
export const holdBooking = rpc(
  z.tuple([HoldInput]),
  async (input) => {
    const user = currentUser();
    if (user === null) throw error(401, "Sign in to book.");
    if (activeHolds(user.id) >= MAX_ACTIVE_HOLDS) {
      throw error(429, "You already have seats held. Pay for them or let them lapse first.");
    }
    const check = validateJourneyDate(input.date, todayInIndia());
    if (!check.ok) throw error(400, "Pick a journey date within the next 120 days.");
    const option = trainsBetween(input.from, input.to, input.date).find(
      (o) => o.number === input.train,
    );
    if (option === undefined)
      throw error(404, "This train does not run between these stations on that date.");
    if (boardingTime(input.date, option.dep.min) <= Date.now()) {
      throw error(409, "This train has already left.");
    }
    if (!option.classes.includes(input.cls))
      throw error(400, `Train ${input.train} has no ${input.cls} class.`);
    const runDate = addDays(input.date, 1 - option.dep.day);
    const window = bookingWindow({
      quota: input.quota,
      cls: input.cls,
      originDate: runDate,
      now: new Date(),
    });
    if (!window.open)
      throw error(
        409,
        `Tatkal booking for this train opens at ${window.opensAt.slice(11, 16)} IST on ${window.opensAt.slice(0, 10)}.`,
      );
    const tatkal = input.quota === "TQ" || input.quota === "PT";
    if (tatkal && input.passengers.length > railConfig.tatkal.maxPassengers) {
      throw error(400, `Tatkal allows up to ${railConfig.tatkal.maxPassengers} passengers.`);
    }

    const pnr = newPnr();
    const fare = fareFor({
      distanceKm: option.distanceKm,
      cls: input.cls,
      quota: input.quota,
      trainType: option.type,
      passengers: input.passengers.length,
    }).total;
    await booking.start({
      pnr,
      userId: user.id,
      train: option.number,
      runDate,
      journeyDate: input.date,
      departsAt: boardingTime(input.date, option.dep.min),
      fromSeq: option.fromSeq,
      toSeq: option.toSeq,
      fromCode: input.from,
      toCode: input.to,
      cls: input.cls,
      quota: input.quota,
      fare,
      passengers: input.passengers,
    });
    let held: Awaited<ReturnType<typeof booking.send>>;
    try {
      held = await booking.send({ pnr }, "hold");
    } catch {
      throw error(409, "Those seats were just taken. Search again for current availability.");
    }
    if (!held.applied) throw error(409, held.errors?.passengers ?? "Could not hold seats.");

    const { intent } = await payments().createIntent({ reference: pnr, amount: fare });
    await payment.start({ intent, pnr, amount: fare });
    await payment.send({ intent }, "open");
    await booking.send({ pnr }, "pay", { intent });
    return { pnr, intent };
  },
  { response: z.object({ pnr: z.string(), intent: z.string() }) },
);

export interface PassengerRow {
  seq: number;
  name: string;
  age: number;
  gender: string;
  bookingStatus: string;
  currentStatus: string;
}

export interface BookingDetails {
  pnr: string;
  train: string;
  /** The day the train leaves its origin: the run a running-status link points to. */
  runDate: string;
  trainName: string;
  journeyDate: string;
  fromCode: string;
  toCode: string;
  cls: string;
  quota: string;
  fare: number;
  status: string;
  intent: string | null;
  passengers: PassengerRow[];
  refunds: { id: string; amount: number; status: string; reason: string }[];
}

/** A booking as its owner sees it, or null when it is not theirs. */
export function bookingFor(pnr: string, userId: number): BookingDetails | null {
  const row = db._db
    .query(
      `SELECT b.pnr, b.train, b.run_date AS runDate, t.name AS trainName, b.journey_date AS journeyDate, b.from_code AS fromCode,
         b.to_code AS toCode, b.cls, b.quota, b.fare_paise AS fare, b.status, b.payment_intent AS intent
       FROM bookings b JOIN trains t ON t.number = b.train WHERE b.pnr = ? AND b.user_id = ?`,
    )
    .get(pnr, userId) as Omit<BookingDetails, "passengers" | "refunds"> | null;
  if (row === null) return null;
  const passengers = db._db
    .query(
      `SELECT seq, name, age, gender, booking_status AS bookingStatus, current_status AS currentStatus
       FROM passengers WHERE pnr = ? ORDER BY seq`,
    )
    .all(pnr) as PassengerRow[];
  const refunds = db._db
    .query("SELECT id, amount, status, reason FROM refunds WHERE pnr = ? ORDER BY created_at")
    .all(pnr) as BookingDetails["refunds"];
  return { ...row, passengers, refunds };
}

const PassengerJson = z.object({
  seq: z.number(),
  name: z.string(),
  age: z.number(),
  gender: z.string(),
  bookingStatus: z.string(),
  currentStatus: z.string(),
});

export const BookingJson = z.object({
  pnr: z.string(),
  train: z.string(),
  runDate: z.string(),
  trainName: z.string(),
  journeyDate: z.string(),
  fromCode: z.string(),
  toCode: z.string(),
  cls: z.string(),
  quota: z.string(),
  fare: z.number(),
  status: z.string(),
  intent: z.string().nullable(),
  passengers: z.array(PassengerJson),
  refunds: z.array(
    z.object({ id: z.string(), amount: z.number(), status: z.string(), reason: z.string() }),
  ),
});

/** Refreshes the booking page after its run moves (payment confirmed, lapsed). */
export const myBooking = rpc(
  z.tuple([z.string().regex(/^\d{10}$/)]),
  async (pnr) => {
    const user = currentUser();
    if (user === null) throw error(401, "Sign in to see your booking.");
    const details = bookingFor(pnr, user.id);
    if (details === null) throw error(404, "No such booking.");
    return details;
  },
  { response: BookingJson },
);

export interface BookingSummary {
  pnr: string;
  train: string;
  trainName: string;
  journeyDate: string;
  fromCode: string;
  toCode: string;
  cls: string;
  status: string;
}

export function bookingsOf(userId: number): BookingSummary[] {
  return db._db
    .query(
      `SELECT b.pnr, b.train, t.name AS trainName, b.journey_date AS journeyDate, b.from_code AS fromCode,
         b.to_code AS toCode, b.cls, b.status
       FROM bookings b JOIN trains t ON t.number = b.train WHERE b.user_id = ? ORDER BY b.created_at DESC`,
    )
    .all(userId) as BookingSummary[];
}

/** What cancelling some passengers would give back now, before they confirm. */
export const refundPreview = rpc(
  z.tuple([z.string().regex(/^\d{10}$/), z.array(z.number().int().min(1).max(6)).min(1).max(6)]),
  async (pnr, seqs) => {
    const user = currentUser();
    if (user === null) throw error(401, "Sign in to cancel.");
    const row = db._db
      .query(
        `SELECT b.cls, b.quota, b.fare_paise AS fare, b.journey_date AS date, b.run_date AS runDate, b.train,
           (SELECT count(*) FROM passengers p WHERE p.pnr = b.pnr) AS count,
           (SELECT dep_min FROM train_stops s WHERE s.train = b.train AND s.seq = b.from_seq) AS depMin
         FROM bookings b WHERE b.pnr = ? AND b.user_id = ?`,
      )
      .get(pnr, user.id) as {
      cls: ClassCodeType;
      quota: QuotaCodeType;
      fare: number;
      date: string;
      runDate: string;
      train: string;
      count: number;
      depMin: number;
    } | null;
    if (row === null) throw error(404, "No such booking.");
    const run = db._db
      .query("SELECT status FROM runs WHERE train = ? AND date = ?")
      .get(row.train, row.runDate) as {
      status: string;
    } | null;
    let refund = 0;
    let charge = 0;
    for (const seq of seqs) {
      const passenger = db._db
        .query("SELECT current_status AS status FROM passengers WHERE pnr = ? AND seq = ?")
        .get(pnr, seq) as { status: string } | null;
      if (passenger === null || passenger.status.startsWith("CAN")) continue;
      const result = refundFor({
        status: passenger.status.startsWith("CNF")
          ? "CNF"
          : passenger.status.startsWith("RAC")
            ? "RAC"
            : "WL",
        cls: row.cls,
        quota: row.quota,
        farePaid: Math.floor(row.fare / row.count),
        departsAt: boardingTime(row.date, row.depMin),
        now: Date.now(),
        charted: run?.status === "charted",
      });
      refund += result.refund;
      charge += result.charge;
    }
    return { refund, charge };
  },
  { response: z.object({ refund: z.number(), charge: z.number() }) },
);

const TripLeg = z.object({
  train: z.string().regex(/^\d{4,5}$/),
  date: z.string(),
  from: z.string().min(1).max(8),
  to: z.string().min(1).max(8),
});

export const TripInput = z.object({
  legs: z.array(TripLeg).min(2).max(3),
  cls: ClassCode,
  quota: QuotaCode,
  passengers: z.array(PassengerInput).min(1).max(railConfig.maxPassengers),
});

/**
 * Holds every leg of a planned trip under one trip id and opens one payment for them all.
 * All or nothing: if a leg cannot be held, the legs already held are released at once.
 */
export const holdTrip = rpc(
  z.tuple([TripInput]),
  async (input) => {
    const user = currentUser();
    if (user === null) throw error(401, "Sign in to book.");
    // A trip's legs count as unpaid tickets like any other: the same cap applies.
    if (activeHolds(user.id) + input.legs.length > MAX_UNPAID_TICKETS) {
      throw error(429, "You already have seats held. Pay for them or let them lapse first.");
    }
    // Everything checkable is checked before any seat is held.
    const checked = checkTrip(input.legs, input.quota, Date.now());
    if (!checked.ok) throw error(409, `${checked.reason} Plan again.`);
    if (checked.legs.some((leg) => !leg.option.classes.includes(input.cls))) {
      throw error(409, `A train on this trip has no ${input.cls} class. Plan again.`);
    }

    const tripId = `trip_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const shares: { pnr: string; amount: number }[] = [];
    // Lets go of every leg held so far; one leg that will not let go does not stop the rest.
    const release = async (): Promise<void> => {
      for (const share of shares) {
        await booking.send({ pnr: share.pnr }, "release").catch((cause: unknown) => {
          console.error(`[trip] could not release ${share.pnr}`, cause);
        });
      }
    };
    try {
      for (const { ref: leg, option } of checked.legs) {
        const pnr = newPnr();
        const fare = fareFor({
          distanceKm: option.distanceKm,
          cls: input.cls,
          quota: input.quota,
          trainType: option.type,
          passengers: input.passengers.length,
        }).total;
        await booking.start({
          pnr,
          userId: user.id,
          tripId,
          train: option.number,
          runDate: addDays(leg.date, 1 - option.dep.day),
          journeyDate: leg.date,
          departsAt: boardingTime(leg.date, option.dep.min),
          fromSeq: option.fromSeq,
          toSeq: option.toSeq,
          fromCode: leg.from,
          toCode: leg.to,
          cls: input.cls,
          quota: input.quota,
          fare,
          passengers: input.passengers,
        });
        const held = await booking.send({ pnr }, "hold").catch(() => null);
        if (held === null || !held.applied || held.errors !== undefined) {
          throw error(
            409,
            `No seats left on ${leg.train} from ${leg.from} to ${leg.to}. Plan again.`,
          );
        }
        shares.push({ pnr, amount: fare });
      }
      const total = shares.reduce((sum, share) => sum + share.amount, 0);
      const { intent } = await payments().createIntent({ reference: tripId, amount: total });
      await payment.start({ intent, pnr: tripId, amount: total, bookings: shares });
      await payment.send({ intent }, "open");
      for (const share of shares) await booking.send({ pnr: share.pnr }, "pay", { intent });
      return { tripId, intent };
    } catch (cause) {
      await release();
      throw cause;
    }
  },
  { response: z.object({ tripId: z.string(), intent: z.string() }) },
);

export interface TripLegSummary extends BookingSummary {
  passengers: { seq: number; currentStatus: string }[];
}

/** A trip's legs as its owner sees them, in travel order; null when not theirs. */
export function tripFor(tripId: string, userId: number): TripLegSummary[] | null {
  const rows = db._db
    .query(
      `SELECT b.pnr, b.train, t.name AS trainName, b.journey_date AS journeyDate, b.from_code AS fromCode,
         b.to_code AS toCode, b.cls, b.status
       FROM bookings b JOIN trains t ON t.number = b.train
       WHERE b.trip_id = ? AND b.user_id = ? ORDER BY b.journey_date, b.created_at`,
    )
    .all(tripId, userId) as BookingSummary[];
  if (rows.length === 0) return null;
  return rows.map((row) => ({
    ...row,
    passengers: db._db
      .query(
        "SELECT seq, current_status AS currentStatus FROM passengers WHERE pnr = ? ORDER BY seq",
      )
      .all(row.pnr) as { seq: number; currentStatus: string }[],
  }));
}

export const myTrip = rpc(z.tuple([z.string().regex(/^trip_[a-f0-9]{16}$/)]), async (tripId) => {
  const user = currentUser();
  if (user === null) throw error(401, "Sign in to see your trip.");
  const legs = tripFor(tripId, user.id);
  if (legs === null) throw error(404, "No such trip.");
  return legs;
});
