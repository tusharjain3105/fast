import type { Ctx } from "@fast/core";

import { lastLink } from "../../flows/signin.flow";

// PRD-150 task 4: the e2e's mailbox. The last link the sign-in sent to an address, and
// whether this browser is signed in.
export function GET({ query, request }: Ctx): { link: string | null; signedIn: boolean } {
  const cookie = request.headers.get("cookie") ?? "";
  return {
    link: lastLink(query.email ?? ""),
    signedIn: cookie.split(/;\s*/).includes("fixture-signed-in=1"),
  };
}
