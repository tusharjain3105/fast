// PNR status as anyone may see it, the way IRCTC shows it: the journey and each passenger's
// status by number. No names, ages, gender, mobile or fare (owner decision, 2026-10-30).
import db from "../../db";

export interface PublicPnr {
  pnr: string;
  train: string;
  trainName: string;
  journeyDate: string;
  from: string;
  to: string;
  cls: string;
  quota: string;
  status: string;
  chart: "Chart not prepared" | "Chart prepared";
  passengers: { number: number; bookingStatus: string; currentStatus: string }[];
}

// Holds, lapsed and failed bookings never had a ticket, so they have no public status.
const TICKETED = ["CONFIRMED", "RAC", "WAITLISTED", "CANCELLED"];

export function publicPnr(pnr: string): PublicPnr | null {
  const row = db._db
    .query(
      `SELECT b.pnr, b.train, t.name AS trainName, b.journey_date AS journeyDate, b.from_code AS "from",
         b.to_code AS "to", b.cls, b.quota, b.status, r.status AS runStatus
       FROM bookings b JOIN trains t ON t.number = b.train
       LEFT JOIN runs r ON r.train = b.train AND r.date = b.run_date
       WHERE b.pnr = ?`,
    )
    .get(pnr) as (Omit<PublicPnr, "chart" | "passengers"> & { runStatus: string | null }) | null;
  if (row === null || !TICKETED.includes(row.status)) return null;
  const passengers = db._db
    .query(
      `SELECT seq AS number, booking_status AS bookingStatus, current_status AS currentStatus
       FROM passengers WHERE pnr = ? ORDER BY seq`,
    )
    .all(pnr) as PublicPnr["passengers"];
  const { runStatus, ...journey } = row;
  return {
    ...journey,
    chart: runStatus === "charted" ? "Chart prepared" : "Chart not prepared",
    passengers,
  };
}
