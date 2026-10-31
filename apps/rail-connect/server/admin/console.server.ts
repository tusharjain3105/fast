import { error } from "@fast/core";
import { rpc } from "@fast/core/server";
import { z } from "zod";

import db from "../../db";
import { chartRun } from "../domain/charting.server";
import { canSeeZone, requireStaff, type Staff, zoneCondition } from "./access.server";

const PAGE_SIZE = 25;

export interface AdminBooking {
  pnr: string;
  train: string;
  trainName: string;
  zone: string | null;
  journeyDate: string;
  fromCode: string;
  toCode: string;
  cls: string;
  status: string;
  passengers: number;
}

export function listBookings(
  staff: Staff,
  filters: { status?: string; train?: string; date?: string; page: number },
): { rows: AdminBooking[]; more: boolean } {
  const zone = zoneCondition(staff);
  const where = [zone.sql];
  const params: (string | number)[] = [...zone.params];
  if (filters.status !== undefined && filters.status !== "") {
    where.push("b.status = ?");
    params.push(filters.status);
  }
  if (filters.train !== undefined && filters.train !== "") {
    where.push("b.train = ?");
    params.push(filters.train);
  }
  if (filters.date !== undefined && filters.date !== "") {
    where.push("b.journey_date = ?");
    params.push(filters.date);
  }
  const rows = db._db
    .query(
      `SELECT b.pnr, b.train, t.name AS trainName, t.zone, b.journey_date AS journeyDate, b.from_code AS fromCode,
         b.to_code AS toCode, b.cls, b.status, (SELECT count(*) FROM passengers p WHERE p.pnr = b.pnr) AS passengers
       FROM bookings b JOIN trains t ON t.number = b.train
       WHERE ${where.join(" AND ")} ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, PAGE_SIZE + 1, (filters.page - 1) * PAGE_SIZE) as AdminBooking[];
  return { rows: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

export interface AdminRun {
  id: number;
  train: string;
  trainName: string;
  zone: string | null;
  date: string;
  status: string;
  departsAt: number;
  sold: { cls: string; cnf: number; rac: number; wl: number }[];
  /** Whether "Prepare chart now" is offered: leaving within 24 hours and not charted yet. */
  chartable: boolean;
}

const CHART_EARLY_MS = 24 * 3_600_000;

export function listRuns(staff: Staff, date: string, now: number = Date.now()): AdminRun[] {
  const zone = zoneCondition(staff);
  const runs = db._db
    .query(
      `SELECT r.id, r.train, t.name AS trainName, t.zone, r.date, r.status, r.departs_at AS departsAt
       FROM runs r JOIN trains t ON t.number = r.train WHERE ${zone.sql} AND r.date = ? ORDER BY r.departs_at`,
    )
    .all(...zone.params, date) as Omit<AdminRun, "sold" | "chartable">[];
  return runs.map((run) => ({
    ...run,
    sold: db._db
      .query(
        `SELECT cls, sum(kind = 'CNF') AS cnf, sum(kind = 'RAC') AS rac, sum(kind = 'WL') AS wl
         FROM allocations WHERE run = ? GROUP BY cls ORDER BY cls`,
      )
      .all(run.id) as AdminRun["sold"],
    chartable:
      run.status === "scheduled" && run.departsAt > now && run.departsAt - now <= CHART_EARLY_MS,
  }));
}

export const chartNow = rpc(
  z.tuple([z.number().int().positive()]),
  async (runId) => {
    const staff = requireStaff();
    const run = db._db
      .query(
        "SELECT r.status, r.departs_at AS departsAt, t.zone FROM runs r JOIN trains t ON t.number = r.train WHERE r.id = ?",
      )
      .get(runId) as { status: string; departsAt: number; zone: string | null } | null;
    if (run === null || !canSeeZone(staff, run.zone)) throw error(404, "No such run.");
    const now = Date.now();
    if (run.status !== "scheduled") return { status: run.status };
    if (run.departsAt <= now || run.departsAt - now > CHART_EARLY_MS) {
      throw error(409, "A chart can be prepared early only in the last 24 hours before departure.");
    }
    chartRun(runId, staff.id);
    return { status: "charted" };
  },
  { response: z.object({ status: z.string() }) },
);
