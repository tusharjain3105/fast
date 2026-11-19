import db from "../../db";
import { todayInIndia } from "../domain/dates";
import { type Staff, zoneCondition } from "./access.server";

export interface Dashboard {
  zoneLabel: string;
  bookingsToday: number;
  unpaidHolds: number;
  waitlisted: number;
  openDisputes: number;
  runsToChart: number;
}

const DAY_MS = 86_400_000;

export function dashboardFor(staff: Staff, now: number = Date.now()): Dashboard {
  const zone = zoneCondition(staff);
  const today = Date.parse(`${todayInIndia(new Date(now))}T00:00:00+05:30`);
  const count = (sql: string, ...params: (string | number)[]): number =>
    (db._db.query(sql).get(...params) as { n: number }).n;
  return {
    zoneLabel: staff.role === "admin" ? "All zones" : `${staff.zone ?? ""} zone`,
    bookingsToday: count(
      `SELECT count(*) AS n FROM bookings b JOIN trains t ON t.number = b.train WHERE ${zone.sql} AND b.created_at >= ? AND b.status IN ('CONFIRMED','RAC','WAITLISTED')`,
      ...zone.params,
      today,
    ),
    unpaidHolds: count(
      `SELECT count(*) AS n FROM bookings b JOIN trains t ON t.number = b.train WHERE ${zone.sql} AND b.status IN ('HELD','PAYING')`,
      ...zone.params,
    ),
    // A range, not LIKE 'WL %': the same rows ("WL 1", "WL 12"), but it can use an index.
    waitlisted: count(
      `SELECT count(*) AS n FROM passengers p JOIN bookings b ON b.pnr = p.pnr JOIN trains t ON t.number = b.train WHERE ${zone.sql} AND p.current_status >= 'WL ' AND p.current_status < 'WL!'`,
      ...zone.params,
    ),
    openDisputes: count(
      `SELECT count(*) AS n FROM disputes d WHERE ${zoneCondition(staff, "d").sql} AND d.status IN ('opened','awaiting_operator','awaiting_passenger','escalated')`,
      ...zone.params,
    ),
    runsToChart: count(
      `SELECT count(*) AS n FROM runs r JOIN trains t ON t.number = r.train WHERE ${zone.sql} AND r.status = 'scheduled' AND r.charts_at BETWEEN ? AND ?`,
      ...zone.params,
      now,
      now + DAY_MS,
    ),
  };
}
