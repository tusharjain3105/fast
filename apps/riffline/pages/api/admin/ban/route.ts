import { RiffError } from "../../../../domain/errors";
import { can } from "../../../../domain/rbac";
import { banUser, findUserByHandle, unbanUser } from "../../../../domain/users";
import { requireUser, toActor } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { errorResponse, json } from "../../../../lib/http";

export async function POST({
  request,
  body,
}: {
  request: Request;
  body?: { handle?: string; banned?: boolean };
}) {
  try {
    const actor = await requireUser(request);
    const target = findUserByHandle(db, body?.handle ?? "");
    if (target === null) throw new RiffError("not-found", "No account with that handle.");

    // The target's role and id both matter: a moderator may act on members only,
    // and nobody may act on themselves.
    if (!can(toActor(actor), "user:ban", { targetRole: target.role, targetUserId: target.id })) {
      throw new RiffError("forbidden", "You cannot moderate that account.");
    }

    const banned = body?.banned !== false;
    if (banned) banUser(db, target.id);
    else unbanUser(db, target.id);
    return json({ handle: target.handle, banned });
  } catch (error) {
    return errorResponse(error);
  }
}
