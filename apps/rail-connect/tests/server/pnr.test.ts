import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { publicPnr } from "../../server/domain/pnr.server";
import { rateLimit } from "../../server/domain/rate-limit.server";
import { db } from "../helpers/db";

function seedBooking(pnr: string): void {
  db._db.run(
    `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at)
     VALUES (?, 1, '12951', '2027-05-01', '2027-05-01', 'BCT', 'NDLS', 0, 5, '3A', 'GN', 449000, 'CONFIRMED', 0)`,
    [pnr],
  );
  db._db.run(
    "INSERT INTO passengers (pnr, seq, name, age, gender, berth_pref, booking_status, current_status) VALUES (?, 1, 'Asha Verma', 34, 'F', 'LB', 'CNF/B1/1/LB', 'CNF/B1/1/LB')",
    [pnr],
  );
}

function keysDeep(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysDeep(item, into);
  else if (typeof value === "object" && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      keysDeep(inner, into);
    }
  }
  return into;
}

describe("publicPnr()", () => {
  it("shows the journey and each passenger's status, nothing personal", () => {
    seedBooking("5000000001");
    const view = publicPnr("5000000001");
    expect(view).toMatchObject({
      pnr: "5000000001",
      train: "12951",
      from: "BCT",
      to: "NDLS",
      cls: "3A",
      chart: "Chart not prepared",
      passengers: [{ number: 1, bookingStatus: "CNF/B1/1/LB", currentStatus: "CNF/B1/1/LB" }],
    });
    const keys = keysDeep(view);
    for (const personal of ["name", "age", "gender", "mobile", "fare", "userId", "user_id"]) {
      expect(keys.has(personal)).toBe(false);
    }
    expect(JSON.stringify(view)).not.toContain("Asha");
  });

  it("an unknown or unpaid PNR is null", () => {
    expect(publicPnr("5999999999")).toBeNull();
  });
});

describe("rateLimit()", () => {
  it("allows the limit in the window, refuses the next, and forgets old hits", () => {
    let now = 10_000_000;
    const allowed = Array.from({ length: 31 }, () =>
      rateLimit(db._db, "pnr:1.2.3.4", 30, 600_000, now),
    );
    expect(allowed.filter(Boolean)).toHaveLength(30);
    expect(allowed.at(-1)).toBe(false);
    now += 600_001;
    expect(rateLimit(db._db, "pnr:1.2.3.4", 30, 600_000, now)).toBe(true);
  });
});
