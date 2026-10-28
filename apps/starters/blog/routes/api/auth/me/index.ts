// GET /api/auth/me - the current session user, or null.
import { route } from "@fast/core/server";
import { z } from "zod";

import { PublicUser } from "../../../../lib/schemas";
import { session } from "../../../../session";

// The response schema is the list of user fields this endpoint may send. Anything
// else the session holds stays on the server.
export const GET = route(
  { response: z.object({ user: PublicUser.nullable() }) },
  async ({ request }) => ({ user: (await session.get(request)) ?? null }),
);
