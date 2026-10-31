import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { disputeMessages, raiseCheck } from "../../server/disputes.server";
import { db } from "../helpers/db";

function booking(pnr: string, user: number): void {
  db._db.run(
    `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at)
     VALUES (?, ?, '12951', '2027-06-01', '2027-06-01', 'BCT', 'NDLS', 0, 5, '3A', 'GN', 1, 'CONFIRMED', 0)`,
    [pnr, user],
  );
}

describe("raiseCheck()", () => {
  it("refuses a booking that is not the user's", () => {
    booking("6100000001", 50);
    expect(raiseCheck(51, "6100000001")).toEqual({ ok: false, reason: "No such booking." });
  });

  it("gives the train's zone for the user's own booking", () => {
    booking("6100000002", 50);
    expect(raiseCheck(50, "6100000002")).toEqual({ ok: true, zone: "WR" });
  });

  it("one open dispute per booking", () => {
    booking("6100000003", 50);
    db._db.run(
      "INSERT INTO disputes (id, pnr, user_id, zone, category, status, created_at, updated_at) VALUES ('dp_x', '6100000003', 50, 'WR', 'service', 'awaiting_operator', 0, 0)",
    );
    expect(raiseCheck(50, "6100000003")).toMatchObject({ ok: false });
    db._db.run("UPDATE disputes SET status = 'closed' WHERE id = 'dp_x'");
    expect(raiseCheck(50, "6100000003")).toMatchObject({ ok: true });
  });
});

describe("disputeMessages()", () => {
  it("returns a thread in order, markup kept as text", () => {
    db._db.run(
      "INSERT INTO dispute_messages (dispute_id, author_id, author_role, body, at) VALUES ('dp_m', 50, 'passenger', '<b>hi</b>', 1), ('dp_m', 2, 'staff', 'hello', 2)",
    );
    expect(disputeMessages("dp_m").map((message) => message.body)).toEqual(["<b>hi</b>", "hello"]);
  });
});
