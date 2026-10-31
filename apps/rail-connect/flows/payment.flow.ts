// One payment intent, driven by the provider's webhooks (external events, once each by the
// provider's event id). It tells the booking when money arrives, and refunds money that
// arrives too late for the booking to use.
import { flow, ignore } from "@fast/core/flow";
import { z } from "zod";

import { payments } from "../server/adapters/payments/index.server";
import { booking } from "./booking.flow";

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
      // resent webhook for an ended run would then try to start one (docs/gaps.md).
      on: { open: "pending", succeeded: ignore, failed: ignore },
    },
    pending: {
      after: { "15m": "timed_out" },
      on: {
        succeeded: { input: z.object({ providerRef: z.string() }).partial(), handle: "succeeded" },
        failed: { input: z.object({ reason: z.string() }).partial(), handle: "failed" },
      },
    },
    succeeded: {
      enter: ({ data, effect }) => effect("confirmBooking", { pnr: data.pnr, intent: data.intent }),
      on: { refund: "refunded", succeeded: ignore, failed: ignore },
    },
    timed_out: {
      // Money can still arrive after the booking gave up its seats: refund it.
      after: { "7d": "closed" },
      on: { succeeded: "refunded", failed: ignore },
    },
    failed: {
      final: true,
      enter: ({ data, effect }) => effect("failBooking", { pnr: data.pnr, intent: data.intent }),
    },
    refunded: {
      final: true,
      enter: ({ data, effect }) => effect("refund", { intent: data.intent, amount: data.amount }),
    },
    closed: { final: true },
  },
});
