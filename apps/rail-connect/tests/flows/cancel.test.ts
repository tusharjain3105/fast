import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { testFlow } from "@fast/core/testing";

import { booking, type BookingData } from "../../flows/booking.flow";
import { refund } from "../../flows/refund.flow";
import { migrate } from "../helpers/flow-db";

let counter = 0;

async function booked(passengers = 2) {
  counter++;
  const data: BookingData = {
    pnr: String(7_000_000_000 + counter),
    userId: 1,
    train: "12951",
    runDate: `2027-08-${String(counter).padStart(2, "0")}`,
    journeyDate: `2027-08-${String(counter).padStart(2, "0")}`,
    departsAt: Date.parse(`2027-08-${String(counter).padStart(2, "0")}T16:40:00+05:30`),
    fromSeq: 0,
    toSeq: 5,
    fromCode: "BCT",
    toCode: "NDLS",
    cls: "3A",
    quota: "GN",
    fare: 224_500 * passengers,
    passengers: Array.from({ length: passengers }, (_, index) => ({
      name: `P${index + 1}`,
      age: 30,
      gender: "F" as const,
      berthPref: "any",
    })),
  };
  // The fake clock starts well before the journey, so cancellations get the 48-hour rule.
  const t = testFlow(booking, {
    data,
    key: { pnr: data.pnr },
    now: Date.parse("2027-07-01T10:00:00+05:30"),
  });
  await migrate(t.database);
  await t.send("hold");
  await t.send("pay", { intent: `pi_${counter}` });
  await t.send("paid", { intent: `pi_${counter}` }, { eventId: `paid_${counter}` });
  return { t, data };
}

const statusOf = (t: ReturnType<typeof testFlow>, pnr: string, seq: number): string =>
  (
    t.database
      .query("SELECT current_status AS s FROM passengers WHERE pnr = ? AND seq = ?")
      .get(pnr, seq) as { s: string }
  ).s;

describe("booking flow: cancel", () => {
  it("cancelling one of two keeps the booking, frees that berth and records the refund", async () => {
    const { t, data } = await booked(2);
    await t.send("cancel", { passengers: [2] }, { eventId: "c1" });
    expect(t.state).toBe("booked");
    expect(statusOf(t, data.pnr, 2)).toBe("CAN");
    expect(statusOf(t, data.pnr, 1)).toMatch(/^CNF/);
    const row = t.database
      .query("SELECT amount, status FROM refunds WHERE pnr = ?")
      .get(data.pnr) as { amount: number; status: string };
    expect(row).toEqual({ amount: 224_500 - 18_900, status: "requested" });
    expect(t.effects.names()).toContain("requestRefund");
  });

  it("cancelling everyone ends the booking", async () => {
    const { t, data } = await booked(2);
    await t.send("cancel", { passengers: [1, 2] }, { eventId: "c2" });
    expect(t.state).toBe("cancelled");
    const row = t.database.query("SELECT status FROM bookings WHERE pnr = ?").get(data.pnr) as {
      status: string;
    };
    expect(row.status).toBe("CANCELLED");
  });

  it("the same cancellation twice refunds once", async () => {
    const { t, data } = await booked(2);
    await t.send("cancel", { passengers: [1] }, { eventId: "c3" });
    const again = await t.send("cancel", { passengers: [1] }, { eventId: "c3" });
    expect(again.duplicate).toBe(true);
    const fresh = await t.send("cancel", { passengers: [1] }, { eventId: "c4" });
    // fail() answers with errors and changes nothing.
    expect(fresh.errors?.passengers).toBeDefined();
    const rows = t.database
      .query("SELECT count(*) AS n FROM refunds WHERE pnr = ?")
      .get(data.pnr) as { n: number };
    expect(rows.n).toBe(1);
  });

  it("a passenger number that is not on the booking is refused", async () => {
    const { t } = await booked(1);
    const result = await t.send("cancel", { passengers: [3] }, { eventId: "c5" });
    expect(result.errors?.passengers).toBeDefined();
  });
});

describe("refund flow", () => {
  it("a refund up to 5,000 rupees is paid at once", async () => {
    const t = testFlow(refund, {
      data: { refundId: "rf-1", pnr: "1", intent: "pi_1", amount: 499_900 },
      key: { refundId: "rf-1" },
    });
    await migrate(t.database);
    await t.send("submit");
    expect(t.state).toBe("paid");
    expect(t.effects.names()).toContain("pay");
  });

  it("a larger refund waits for an admin", async () => {
    const t = testFlow(refund, {
      data: { refundId: "rf-2", pnr: "1", intent: "pi_1", amount: 500_100 },
      key: { refundId: "rf-2" },
    });
    await migrate(t.database);
    await t.send("submit");
    expect(t.state).toBe("needs_approval");
    await t.send("approve", undefined, { actor: "admin:1" });
    expect(t.state).toBe("paid");
  });
});

describe("refund flow: admin decisions", () => {
  it("an approval is audited, and a second click is a duplicate that pays nothing more", async () => {
    const t = testFlow(refund, {
      data: { refundId: "rf-3", pnr: "1", intent: "pi_1", amount: 600_000 },
      key: { refundId: "rf-3" },
    });
    await migrate(t.database);
    await t.send("submit");
    await t.send("approve", undefined, { actor: "admin:1", eventId: "approve:rf-3" });
    const again = await t.send("approve", undefined, { actor: "admin:1", eventId: "approve:rf-3" });
    expect(again.duplicate).toBe(true);
    expect(t.effects.names().filter((name) => name === "pay")).toHaveLength(1);
    const rows = t.database
      .query("SELECT actor, action FROM audit_log WHERE entity = 'refund' AND entity_id = 'rf-3'")
      .all();
    expect(rows).toEqual([{ actor: 1, action: "refund.approve" }]);
  });
});

describe("booking flow: dropped at charting", () => {
  it("passengers dropped by the chart count as cancelled, and cannot be cancelled again", async () => {
    const { t } = await booked(2);
    await t.send("dropped", { passengers: [2] }, { eventId: "d1" });
    expect(t.state).toBe("booked");
    const again = await t.send("cancel", { passengers: [2] }, { eventId: "c9" });
    expect(again.errors?.passengers).toBeDefined();
    await t.send("dropped", { passengers: [1] }, { eventId: "d2" });
    expect(t.state).toBe("cancelled");
  });
});

describe("booking flow: promotions are announced", () => {
  it("a cancellation that promotes another booking queues an announcement", async () => {
    const { t } = await booked(1);
    await t.send("cancel", { passengers: [1] }, { eventId: "c-ann" });
    expect(t.effects.names()).toContain("announce");
  });

  it("a promoted booking moves on without changing state", async () => {
    const { t } = await booked(1);
    const result = await t.send("promoted", undefined, { eventId: "p1" });
    expect(result.applied).toBe(true);
    expect(t.state).toBe("booked");
  });
});

describe("booking flow: cancel trusts the database, not the run's memory", () => {
  it("a passenger the chart already dropped is not refunded again", async () => {
    const { t, data } = await booked(2);
    t.database.run("UPDATE passengers SET current_status = 'CAN/WL' WHERE pnr = ? AND seq = 2", [
      data.pnr,
    ]);
    await t.send("cancel", { passengers: [2] }, { eventId: "c-dropped" });
    const refunds = t.database.query("SELECT amount FROM refunds WHERE pnr = ?").all(data.pnr) as {
      amount: number;
    }[];
    expect(refunds.reduce((sum, row) => sum + row.amount, 0)).toBe(0);
  });

  it("the headline status follows promotions and cancellations", async () => {
    const { t, data } = await booked(2);
    t.database.run("UPDATE passengers SET current_status = 'WL 3' WHERE pnr = ? AND seq = 2", [
      data.pnr,
    ]);
    t.database.run("UPDATE bookings SET status = 'WAITLISTED' WHERE pnr = ?", [data.pnr]);
    await t.send("cancel", { passengers: [2] }, { eventId: "c-head" });
    const row = t.database.query("SELECT status FROM bookings WHERE pnr = ?").get(data.pnr) as {
      status: string;
    };
    expect(row.status).toBe("CONFIRMED");
  });
});
