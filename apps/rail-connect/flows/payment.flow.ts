// One payment intent, driven by the provider's webhooks (external events, once each by the
// provider's event id). It tells the booking when money arrives, and refunds money that
// arrives too late for the booking to use.
import { flow, ignore } from "@fast/core/flow";
import { z } from "zod";

import { payments } from "../server/adapters/payments/index.server";
import { booking } from "./booking.flow";

const Paid = z.object({ amount: z.number(), reference: z.string() });

export interface TripShare {
  pnr: string;
  /** What this booking's share of the payment is, paise. */
  amount: number;
}

export interface ConfirmDeps {
  sendPaid(pnr: string): Promise<{ applied: boolean; duplicate?: boolean }>;
  refund(amount: number, key: string): Promise<void>;
  refundAll(): Promise<void>;
}

/**
 * One payment for one or more bookings (a trip): each booking is told, and money for any
 * booking that can no longer take it (it lapsed first) goes back; all of it when none can.
 */
export async function confirmAll(shares: readonly TripShare[], deps: ConfirmDeps): Promise<void> {
  const refused: TripShare[] = [];
  for (const share of shares) {
    const result = await deps.sendPaid(share.pnr);
    if (!result.applied && result.duplicate !== true) refused.push(share);
  }
  if (refused.length === 0) return;
  if (refused.length === shares.length) {
    await deps.refundAll();
    return;
  }
  for (const share of refused) await deps.refund(share.amount, `leg:${share.pnr}`);
}

function sharesOf(data: { pnr: string; amount: number; bookings: TripShare[] }): TripShare[] {
  return data.bookings.length > 0 ? data.bookings : [{ pnr: data.pnr, amount: data.amount }];
}

export const payment = flow("payment", {
  data: z.object({
    intent: z.string(),
    pnr: z.string(),
    amount: z.number(),
    /** A trip's bookings and their shares; empty for a single booking. */
    bookings: z.array(z.object({ pnr: z.string(), amount: z.number() })).default([]),
  }),
  per: ({ intent }: { intent: string }) => intent,
  from: "server",
  // The run opens with an explicit event once the intent exists at the provider.
  initial: "created",
  external: ["succeeded", "failed"],

  effects: {
    confirmBooking: async ({ intent, shares }: { intent: string; shares: TripShare[] }, { key }) =>
      confirmAll(shares, {
        sendPaid: (pnr) => booking.send({ pnr }, "paid", { intent }, { eventId: `paid:${intent}` }),
        refund: (amount, suffix) => payments().refund({ intent, amount, key: `${key}:${suffix}` }),
        refundAll: async () => {
          await payment.send({ intent }, "refund", undefined, { eventId: `refund:${intent}` });
        },
      }),
    failBooking: async ({ intent, shares }: { intent: string; shares: TripShare[] }) => {
      for (const share of shares) {
        await booking.send(
          { pnr: share.pnr },
          "payment_failed",
          { intent },
          { eventId: `failed:${intent}` },
        );
      }
    },
    refund: ({ intent, amount }: { intent: string; amount: number }, { key }) =>
      payments().refund({ intent, amount, key }),
  },

  states: {
    created: {
      // Ignored here, not handled: an event the initial state accepts can start a run, and a
      // resent webhook for an ended run would then try to start one (docs/gaps.md). Nothing
      // can pay an intent before it opens: its checkout page is only shown after.
      on: { open: "pending", succeeded: ignore, failed: ignore },
    },
    pending: {
      after: { "15m": "timed_out" },
      on: {
        succeeded: {
          input: Paid,
          // Money that is not exactly this booking's fare is never accepted: it goes back.
          handle: ({ input, data, to }) =>
            input.amount === data.amount && input.reference === data.pnr
              ? to("succeeded")
              : to("refunded"),
        },
        failed: "failed",
      },
    },
    succeeded: {
      enter: ({ data, effect }) =>
        effect("confirmBooking", { intent: data.intent, shares: sharesOf(data) }),
      on: { refund: "refunded", succeeded: ignore, failed: ignore },
    },
    // Neither state is final: money can still arrive after a decline or a timeout, and it is
    // refunded however late it comes.
    failed: {
      enter: ({ data, effect }) =>
        effect("failBooking", { intent: data.intent, shares: sharesOf(data) }),
      on: { succeeded: "refunded", failed: ignore },
    },
    timed_out: {
      on: { succeeded: "refunded", failed: ignore },
    },
    refunded: {
      final: true,
      enter: ({ data, effect }) => effect("refund", { intent: data.intent, amount: data.amount }),
    },
  },
});
