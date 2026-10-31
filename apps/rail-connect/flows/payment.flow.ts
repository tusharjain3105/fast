// One payment intent, driven by the provider's webhooks (external events, once each by the
// provider's event id). It tells the booking when money arrives, and refunds money that
// arrives too late for the booking to use.
import { flow, ignore } from "@fast/core/flow";
import { z } from "zod";

import { payments } from "../server/adapters/payments/index.server";
import { booking } from "./booking.flow";

const Paid = z.object({ amount: z.number(), reference: z.string() });

export const payment = flow("payment", {
  data: z.object({ intent: z.string(), pnr: z.string(), amount: z.number() }),
  per: ({ intent }: { intent: string }) => intent,
  from: "server",
  // start() does not arm an initial state's timers (docs/gaps.md), so the run opens explicitly.
  initial: "created",
  external: ["succeeded", "failed"],

  effects: {
    confirmBooking: async ({ pnr, intent }: { pnr: string; intent: string }) => {
      const result = await booking.send({ pnr }, "paid", { intent }, { eventId: `paid:${intent}` });
      // The booking lapsed or failed before the money landed: give it back.
      if (!result.applied && result.duplicate !== true) {
        await payment.send({ intent }, "refund", undefined, { eventId: `refund:${intent}` });
      }
    },
    failBooking: async ({ pnr, intent }: { pnr: string; intent: string }) => {
      await booking.send({ pnr }, "payment_failed", { intent }, { eventId: `failed:${intent}` });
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
      enter: ({ data, effect }) => effect("confirmBooking", { pnr: data.pnr, intent: data.intent }),
      on: { refund: "refunded", succeeded: ignore, failed: ignore },
    },
    // Neither state is final: money can still arrive after a decline or a timeout, and it is
    // refunded however late it comes.
    failed: {
      enter: ({ data, effect }) => effect("failBooking", { pnr: data.pnr, intent: data.intent }),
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
