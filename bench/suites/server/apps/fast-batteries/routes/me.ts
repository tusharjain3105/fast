import { error, Fast } from "@fast/core/server";

import { UNAUTHORIZED_BODY } from "../../shared/batteries.ts";
import type { SessionUser } from "../../shared/batteries.ts";

export function GET(): SessionUser {
  // The root _middleware.ts put the verified user, or null, on the request context.
  const user = Fast.server?.user as SessionUser | null | undefined;
  if (user === null || user === undefined) throw error(401, UNAUTHORIZED_BODY.error);
  return { id: user.id, name: user.name };
}
