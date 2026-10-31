// One refund: paid at once up to the operator limit, otherwise held for an admin (M6).
//
// requested --submit--> paid                       (amount <= INR 5,000)
//           --submit--> needs_approval --approve--> paid
//                                      --reject--> rejected
import { flow } from "@fast/core/flow";
import { z } from "zod";

import db from "../db";
import { payments } from "../server/adapters/payments/index.server";

/** Refunds above this many paise wait for an admin. */
export const APPROVAL_LIMIT = 500_000;

function setStatus(
  db: { write(fn: (tx: import("bun:sqlite").Database) => void): void },
  id: string,
  status: string,
  by?: string,
): void {
  db.write((tx) =>
    tx.run("UPDATE refunds SET status = ?, decided_by = coalesce(?, decided_by) WHERE id = ?", [
      status,
      by ?? null,
      id,
    ]),
  );
}

export const refund = flow("refund", {
  data: z.object({ refundId: z.string(), pnr: z.string(), intent: z.string(), amount: z.number() }),
  per: ({ refundId }: { refundId: string }) => refundId,
  from: "server",
  initial: "requested",

  effects: {
    pay: ({ intent, amount }: { intent: string; amount: number }, { key }) =>
      payments().refund({ intent, amount, key }),
  },

  states: {
    requested: {
      on: {
        submit: {
          handle: ({ data, to }) =>
            data.amount > APPROVAL_LIMIT ? to("needs_approval") : to("paid"),
        },
      },
    },
    needs_approval: {
      title: "Refund waiting for approval",
      enter: ({ data, db }) => setStatus(db, data.refundId, "needs_approval"),
      on: {
        approve: { handle: ({ to }) => to("paid") },
        reject: {
          input: z.object({ reason: z.string().min(3) }),
          handle: ({ to }) => to("rejected"),
        },
      },
    },
    paid: {
      final: true,
      enter({ data, db, effect, actor }) {
        setStatus(db, data.refundId, "paid", typeof actor === "string" ? actor : undefined);
        if (data.amount > 0) effect("pay", { intent: data.intent, amount: data.amount });
      },
    },
    rejected: {
      final: true,
      enter: ({ data, db, actor }) =>
        setStatus(db, data.refundId, "rejected", typeof actor === "string" ? actor : undefined),
    },
  },
});

/** Starts the refund run for a refunds row once, however often the caller retries. */
export async function startRefund(refundId: string): Promise<void> {
  const row = db._db
    .query("SELECT pnr, intent, amount FROM refunds WHERE id = ?")
    .get(refundId) as {
    pnr: string;
    intent: string | null;
    amount: number;
  } | null;
  if (row === null) return;
  await refund.start({ refundId, pnr: row.pnr, intent: row.intent ?? "", amount: row.amount });
  await refund.send({ refundId }, "submit", undefined, { eventId: `submit:${refundId}` });
}
