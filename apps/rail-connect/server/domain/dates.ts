import { railConfig } from "../../configs/rail.config";

export type DateCheck = { ok: true } | { ok: false; reason: "past" | "beyond-arp" | "invalid" };

const DAY_MS = 86_400_000;

/** A calendar date (YYYY-MM-DD) as UTC midnight epoch ms, or null when it is not a real day. */
export function parseDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().startsWith(value) ? time : null;
}

export function addDays(day: string, days: number): string {
  const time = parseDay(day);
  if (time === null) throw new Error(`addDays: not a date: ${day}`);
  return new Date(time + days * DAY_MS).toISOString().slice(0, 10);
}

// India has kept one offset, +05:30, with no daylight saving, since 1945.
const IST_OFFSET_MS = 330 * 60_000;

/** The date in India at `epoch`. Arithmetic, not Intl: the planner calls it in its inner loop. */
export function istDayOf(epoch: number): string {
  return new Date(epoch + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Today's date in India, whatever the server's timezone. */
export function todayInIndia(now: Date = new Date()): string {
  return istDayOf(now.getTime());
}

export function validateJourneyDate(date: string, today: string): DateCheck {
  const day = parseDay(date);
  const start = parseDay(today);
  if (day === null || start === null) return { ok: false, reason: "invalid" };
  if (day < start) return { ok: false, reason: "past" };
  if (day > start + railConfig.arpDays * DAY_MS) return { ok: false, reason: "beyond-arp" };
  return { ok: true };
}

/** Epoch ms of a departure at `minutes` past midnight IST on `date`. */
export function boardingTime(date: string, minutes: number): number {
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  return Date.parse(`${date}T${hours}:${String(minutes % 60).padStart(2, "0")}:00+05:30`);
}
