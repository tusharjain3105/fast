import { publish } from "@fast/core";

import type { Ctx } from "./$types";

// PRD-88 FR3: a POST handler reaches every browser socket in the chat topic. The body is
// published as it came, so a malformed line shows the send schema refusing it.
export function POST({ body }: Ctx): { sent: boolean } {
  return { sent: publish("chat", body as { from: string; text: string }) };
}
