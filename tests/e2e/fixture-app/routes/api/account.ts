// PRD-145: a route handler returning a full account row through a response schema.
import { route } from "@fast/core/server";
import { z } from "zod";

import { accountRow } from "../../server/accounts.server";

export const GET = route({ response: z.object({ id: z.number(), email: z.string() }) }, () =>
  accountRow(),
);
