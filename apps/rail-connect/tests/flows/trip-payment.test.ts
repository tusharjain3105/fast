import { describe, expect, it } from "bun:test";

import { confirmAll } from "../../flows/payment.flow";

function harness(refusing: string[] = []) {
  const refunded: { amount: number; key: string }[] = [];
  let refundedAll = false;
  return {
    refunded,
    get refundedAll() {
      return refundedAll;
    },
    deps: {
      sendPaid: async (pnr: string) =>
        refusing.includes(pnr) ? { applied: false } : { applied: true },
      refund: async (amount: number, key: string) => {
        refunded.push({ amount, key });
      },
      refundAll: async () => {
        refundedAll = true;
      },
    },
  };
}

const legs = [
  { pnr: "1000000001", amount: 100_000 },
  { pnr: "1000000002", amount: 80_000 },
];

describe("confirmAll(): one payment for a trip", () => {
  it("confirms every leg and refunds nothing when all accept", async () => {
    const h = harness();
    await confirmAll(legs, h.deps);
    expect(h.refunded).toEqual([]);
    expect(h.refundedAll).toBe(false);
  });

  it("refunds only the share of a leg that lapsed before the money landed", async () => {
    const h = harness(["1000000002"]);
    await confirmAll(legs, h.deps);
    expect(h.refunded).toEqual([{ amount: 80_000, key: "leg:1000000002" }]);
    expect(h.refundedAll).toBe(false);
  });

  it("refunds everything when no leg can take it", async () => {
    const h = harness(["1000000001", "1000000002"]);
    await confirmAll(legs, h.deps);
    expect(h.refundedAll).toBe(true);
    expect(h.refunded).toEqual([]);
  });
});
