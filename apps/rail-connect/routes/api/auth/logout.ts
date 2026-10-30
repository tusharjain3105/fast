import { route } from "@fast/core/server";
import { z } from "zod";

import { signOut } from "../../../server/auth/session.server";

// A JSON body: Fast's CSRF check needs a token for form posts, never for JSON.
export const POST = route(
  { body: z.object({}).optional(), response: z.object({ ok: z.boolean() }) },
  () => {
    signOut();
    return { ok: true };
  },
);
