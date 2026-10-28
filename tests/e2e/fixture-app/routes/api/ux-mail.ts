import type { Ctx } from "@fast/core";

import { uxMail } from "../../flows/ux.flow";

// PRD-150 task 5: what the ux flows emailed an address, for the e2e.
export function GET({ query }: Ctx): { sent: readonly string[] } {
  return { sent: uxMail(query.to ?? "") };
}
