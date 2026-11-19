// PRD-49: the action a <Form> posts to with JavaScript off and calls over RPC with it on.
import { error, rpc } from "@fast/core/server";
import { z } from "zod";

// On globalThis: under fast dev the registry imports its own copy of this module, and
// the count page must see the same list the action wrote.
const store = globalThis as { __fastSignups?: string[] };

export function signupCount(): number {
  return store.__fastSignups?.length ?? 0;
}

export const createAccount = rpc(
  z.tuple([z.object({ handle: z.string().min(3), email: z.string() })]),
  async (values) => {
    if (values.handle === "taken") throw error(409, "That handle is taken.");
    store.__fastSignups ??= [];
    store.__fastSignups.push(values.handle);
  },
);
