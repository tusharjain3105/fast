// A payment gateway that runs inside the app but behaves like an outside one: it keeps its
// own records (sim_intents), shows its own checkout page (/gateway/[intent]), and tells the
// app what happened only through an HMAC-signed webhook, delivered twice to prove the app
// applies each event once.
import { timingSafeEqual } from "node:crypto";

import { z } from "zod";

import db from "../../../db";
import type { PaymentsAdapter, WebhookEvent } from "./index.server";

const DEV_SECRET = "dev-only-rail-connect-payment-webhook-secret";

// A signed body is still checked: an unknown event type is never read as a failure.
const WebhookEventSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["payment.succeeded", "payment.failed"]),
  intent: z.string(),
  reference: z.string(),
  amount: z.number().int(),
});

export function webhookSecret(): string {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (secret !== undefined && secret !== "") return secret;
  if (process.env.NODE_ENV === "production")
    throw new Error("PAYMENT_WEBHOOK_SECRET must be set in production");
  return DEV_SECRET;
}

export function sign(body: string): string {
  return new Bun.CryptoHasher("sha256", webhookSecret()).update(body).digest("hex");
}

export interface SimIntent {
  intent: string;
  reference: string;
  amount: number;
  status: "open" | "succeeded" | "failed" | "abandoned" | "refunded";
}

export function simIntent(intent: string): SimIntent | null {
  return db._db
    .query("SELECT intent, reference, amount, status FROM sim_intents WHERE intent = ?")
    .get(intent) as SimIntent | null;
}

/** The gateway's checkout outcome: records it and delivers the signed webhook (twice). */
export async function decide(
  intent: string,
  outcome: "succeeded" | "failed",
  origin: string,
): Promise<void> {
  const record = simIntent(intent);
  if (record === null || record.status !== "open") return;
  db._db.run("UPDATE sim_intents SET status = ? WHERE intent = ?", [outcome, intent]);
  const event: WebhookEvent = {
    id: `evt_${crypto.randomUUID()}`,
    type: outcome === "succeeded" ? "payment.succeeded" : "payment.failed",
    intent,
    reference: record.reference,
    amount: record.amount,
  };
  const body = JSON.stringify(event);
  for (let delivery = 0; delivery < 2; delivery++) {
    await fetch(`${origin}/api/v1/webhooks/payments`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-sim-signature": sign(body) },
      body,
    });
  }
}

export const simulatedGateway: PaymentsAdapter = {
  async createIntent({ reference, amount }) {
    const intent = `pi_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    db._db.run(
      "INSERT INTO sim_intents (intent, reference, amount, status, created_at) VALUES (?, ?, ?, 'open', ?)",
      [intent, reference, amount, Date.now()],
    );
    return { intent };
  },
  async refund({ intent }) {
    db._db.run("UPDATE sim_intents SET status = 'refunded' WHERE intent = ?", [intent]);
  },
  async verifyWebhook(request) {
    const body = await request.text();
    const given = Buffer.from(request.headers.get("x-sim-signature") ?? "", "hex");
    const expected = Buffer.from(sign(body), "hex");
    // Constant time, so response timing reveals nothing about the expected signature.
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const parsed = WebhookEventSchema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : null;
  },
};
