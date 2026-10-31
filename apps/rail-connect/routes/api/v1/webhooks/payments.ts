import { route } from "@fast/core/server";

import { payment } from "../../../../flows/payment.flow";
import { payments } from "../../../../server/adapters/payments/index.server";

// The provider signs the request instead of sending a CSRF token.
export const csrf = false;

export const POST = route({}, async ({ request }) => {
  const event = await payments().verifyWebhook(request);
  if (event === null) return Response.json({ error: "Bad signature" }, { status: 401 });
  const result = await payment.send(
    { intent: event.intent },
    event.type === "payment.succeeded" ? "succeeded" : "failed",
    {},
    { eventId: event.id },
  );
  // 200 either way, or the provider retries; `duplicate` marks one of its resends.
  return Response.json({ applied: result.applied, duplicate: result.duplicate === true });
});
