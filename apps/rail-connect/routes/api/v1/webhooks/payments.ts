import { route } from "@fast/core/server";

import { payment } from "../../../../flows/payment.flow";
import { payments } from "../../../../server/adapters/payments/index.server";

// The provider signs the request instead of sending a CSRF token.
export const csrf = false;

export const POST = route({}, async ({ request }) => {
  const event = await payments().verifyWebhook(request);
  if (event === null) return Response.json({ error: "Bad signature" }, { status: 401 });
  const succeeded = event.type === "payment.succeeded";
  const result = await payment.send(
    { intent: event.intent },
    succeeded ? "succeeded" : "failed",
    succeeded ? { amount: event.amount, reference: event.reference } : {},
    { eventId: event.id },
  );
  if (succeeded && !result.applied && result.duplicate !== true) {
    // Money the payment flow did not take: someone must look, it is not refunded by itself.
    console.error(
      `[payments] succeeded webhook not applied: ${event.intent} (${result.reason ?? "unknown"})`,
    );
  }
  // 200 either way, or the provider retries; `duplicate` marks one of its resends.
  return Response.json({ applied: result.applied, duplicate: result.duplicate === true });
});
