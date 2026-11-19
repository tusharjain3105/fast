import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { testFlow } from "@fast/core/testing";

import { booking, type BookingData } from "../../flows/booking.flow";
import { payment } from "../../flows/payment.flow";
import { migrate } from "../helpers/flow-db";

let counter = 0;
function draft(overrides: Partial<BookingData> = {}): BookingData {
  counter++;
  return {
    pnr: String(4_000_000_000 + counter),
    userId: 1,
    train: "12951",
    runDate: `2027-03-${String(counter).padStart(2, "0")}`,
    journeyDate: `2027-03-${String(counter).padStart(2, "0")}`,
    fromSeq: 0,
    toSeq: 5,
    fromCode: "BCT",
    toCode: "NDLS",
    cls: "3A",
    quota: "GN",
    fare: 224_500,
    passengers: [
      { name: "Asha Verma", age: 34, gender: "F", berthPref: "LB" },
      { name: "Ravi Verma", age: 36, gender: "M", berthPref: "any" },
    ],
    ...overrides,
  };
}

async function held(data = draft()) {
  const t = testFlow(booking, { data, key: { pnr: data.pnr } });
  await migrate(t.database);
  await t.send("hold");
  return { t, data };
}

function heldPlaces(t: ReturnType<typeof testFlow>, pnr: string): number {
  const row = t.database
    .query("SELECT count(*) AS n FROM allocations WHERE holder LIKE ?")
    .get(`${pnr}/%`) as { n: number };
  return row.n;
}

describe("booking flow: hold", () => {
  it("hold allocates berths and writes the booking", async () => {
    const { t, data } = await held();
    expect(t.state).toBe("held");
    expect(heldPlaces(t, data.pnr)).toBe(2);
    const row = t.database.query("SELECT status FROM bookings WHERE pnr = ?").get(data.pnr) as {
      status: string;
    };
    expect(row.status).toBe("HELD");
  });

  it("an unpaid hold lapses after 10 minutes and frees its berths", async () => {
    const { t, data } = await held();
    await t.advance("10m");
    expect(t.state).toBe("lapsed");
    expect(heldPlaces(t, data.pnr)).toBe(0);
  });
});

describe("booking flow: payment", () => {
  it("seats are held for 10 minutes while paying, not longer", async () => {
    const { t, data } = await held();
    await t.send("pay", { intent: "pi_hold" });
    await t.advance("10m");
    expect(t.state).toBe("lapsed");
    expect(heldPlaces(t, data.pnr)).toBe(0);
  });

  it("paid while paying confirms, and each passenger keeps a berth", async () => {
    const { t, data } = await held();
    await t.send("pay", { intent: "pi_1" });
    expect(t.state).toBe("paying");
    await t.send("paid", { intent: "pi_1" }, { eventId: "evt_paid_1" });
    expect(t.state).toBe("booked");
    const booked = t.database.query("SELECT status FROM bookings WHERE pnr = ?").get(data.pnr) as {
      status: string;
    };
    expect(booked.status).toBe("CONFIRMED");
    const statuses = t.database
      .query("SELECT booking_status AS s FROM passengers WHERE pnr = ? ORDER BY seq")
      .all(data.pnr) as { s: string }[];
    expect(statuses.every((row) => row.s.startsWith("CNF/B"))).toBe(true);
  });

  it("the same payment event twice applies once", async () => {
    const { t } = await held();
    await t.send("pay", { intent: "pi_2" });
    const first = await t.send("paid", { intent: "pi_2" }, { eventId: "evt_dup" });
    const second = await t.send("paid", { intent: "pi_2" }, { eventId: "evt_dup" });
    expect(first.applied).toBe(true);
    expect(second.duplicate).toBe(true);
  });

  it("a failed payment ends the booking and frees its berths", async () => {
    const { t, data } = await held();
    await t.send("pay", { intent: "pi_3" });
    await t.send("payment_failed", { intent: "pi_3" }, { eventId: "evt_fail" });
    expect(t.state).toBe("failed");
    expect(heldPlaces(t, data.pnr)).toBe(0);
  });

  it("money that arrives after the hold lapsed is refused, so the payment refunds it", async () => {
    const { t } = await held();
    await t.send("pay", { intent: "pi_4" });
    await t.advance("15m");
    expect(t.state).toBe("lapsed");
    const late = await t.send("paid", { intent: "pi_4" }, { eventId: "evt_late" });
    expect(late.applied).toBe(false);
  });
});

describe("payment flow", () => {
  it("a succeeded webhook asks the booking to confirm", async () => {
    const t = testFlow(payment, {
      data: { intent: "pi_10", pnr: "4999999999", amount: 100 },
      key: { intent: "pi_10" },
    });
    await t.send("open");
    await t.send("succeeded", { amount: 100, reference: "4999999999" }, { eventId: "w1" });
    expect(t.state).toBe("succeeded");
    expect(t.effects.names()).toContain("confirmBooking");
  });

  it("money after the payment timed out is refunded", async () => {
    const t = testFlow(payment, {
      data: { intent: "pi_11", pnr: "4999999998", amount: 100 },
      key: { intent: "pi_11" },
    });
    await t.send("open");
    await t.advance("15m");
    expect(t.state).toBe("timed_out");
    await t.send("succeeded", { amount: 100, reference: "4999999998" }, { eventId: "w2" });
    expect(t.state).toBe("refunded");
    expect(t.effects.names()).toContain("refund");
  });

  it("a failed webhook tells the booking", async () => {
    const t = testFlow(payment, {
      data: { intent: "pi_12", pnr: "4999999997", amount: 100 },
      key: { intent: "pi_12" },
    });
    await t.send("open");
    await t.send("failed", { reason: "declined" }, { eventId: "w3" });
    expect(t.state).toBe("failed");
    expect(t.effects.names()).toContain("failBooking");
  });
});

describe("payment flow: money is never dropped", () => {
  const start = async (intent: string) => {
    const t = testFlow(payment, {
      data: { intent, pnr: "4999999990", amount: 100 },
      key: { intent },
    });
    await t.send("open");
    return t;
  };

  it("money after a declined payment is refunded", async () => {
    const t = await start("pi_20");
    await t.send("failed", { reason: "declined" }, { eventId: "x1" });
    await t.send("succeeded", { amount: 100, reference: "4999999990" }, { eventId: "x2" });
    expect(t.state).toBe("refunded");
  });

  it("money long after the payment timed out is still refunded", async () => {
    const t = await start("pi_21");
    await t.advance("15m");
    await t.advance("30d");
    await t.send("succeeded", { amount: 100, reference: "4999999990" }, { eventId: "x3" });
    expect(t.state).toBe("refunded");
  });

  it("a payment of the wrong amount or for another booking is refunded, not accepted", async () => {
    const short = await start("pi_22");
    await short.send("succeeded", { amount: 99, reference: "4999999990" }, { eventId: "x4" });
    expect(short.state).toBe("refunded");
    expect(short.effects.names()).not.toContain("confirmBooking");
    const other = await start("pi_23");
    await other.send("succeeded", { amount: 100, reference: "1111111111" }, { eventId: "x5" });
    expect(other.state).toBe("refunded");
  });
});

describe("payment flow: resends after the run ended", () => {
  it("the provider's resend of a failure answers as a duplicate", async () => {
    const t = testFlow(payment, {
      data: { intent: "pi_13", pnr: "4999999996", amount: 100 },
      key: { intent: "pi_13" },
    });
    await t.send("open");
    await t.send("failed", { reason: "declined" }, { eventId: "w4" });
    expect(t.state).toBe("failed");
    const again = await t.send("failed", { reason: "declined" }, { eventId: "w4" });
    expect(again.duplicate).toBe(true);
  });
});

describe("booking flow: a trip leg let go", () => {
  it("release frees a held leg at once, without waiting 10 minutes", async () => {
    const { t, data } = await held();
    await t.send("release");
    expect(t.state).toBe("abandoned");
    expect(heldPlaces(t, data.pnr)).toBe(0);
  });
});
