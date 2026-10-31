import "../helpers/db";

import { describe, expect, it } from "bun:test";

import { db } from "../helpers/db";
import { activeHolds, MAX_ACTIVE_HOLDS } from "../../server/booking.server";

describe("activeHolds()", () => {
  it("counts a user's held and paying bookings only", () => {
    const insert = (pnr: string, user: number, status: string): void => {
      db._db.run(
        `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at)
         VALUES (?, ?, '12951', '2027-06-01', '2027-06-01', 'BCT', 'NDLS', 0, 5, '3A', 'GN', 1, ?, 0)`,
        [pnr, user, status],
      );
    };
    insert("6000000001", 77, "HELD");
    insert("6000000002", 77, "PAYING");
    insert("6000000003", 77, "CONFIRMED");
    insert("6000000004", 78, "HELD");
    expect(activeHolds(77)).toBe(2);
    expect(MAX_ACTIVE_HOLDS).toBe(2);
  });
});
