// The app talks to a payment provider only through this interface. v1 ships a simulated
// gateway (simulated.server.ts); a real one (Razorpay, PayU) is another implementation
// picked in configs/providers.config.ts.
import { simulatedGateway } from "./simulated.server";

export interface WebhookEvent {
  /** The provider's event id: its retries of one event carry the same id. */
  id: string;
  type: "payment.succeeded" | "payment.failed";
  intent: string;
  reference: string;
  amount: number;
}

export interface PaymentsAdapter {
  createIntent(input: { reference: string; amount: number }): Promise<{ intent: string }>;
  refund(input: { intent: string; amount: number; key: string }): Promise<void>;
  /** The event a webhook request carries, or null when its signature does not verify. */
  verifyWebhook(request: Request): Promise<WebhookEvent | null>;
}

export function payments(): PaymentsAdapter {
  return simulatedGateway;
}
