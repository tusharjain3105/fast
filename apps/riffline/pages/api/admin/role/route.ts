import { RiffError } from "../../../../domain/errors";
import { can } from "../../../../domain/rbac";
import { assignRole, findUserByHandle, type StoredRole } from "../../../../domain/users";
import { requireUser, toActor } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { errorResponse, json } from "../../../../lib/http";

export async function POST({
  request,
  body,
}: {
  request: Request;
  body?: { handle?: string; role?: StoredRole };
}) {
  try {
    const actor = await requireUser(request);
    if (!can(toActor(actor), "user:assign-role")) {
      throw new RiffError("forbidden", "Only an admin can change roles.");
    }
    const target = findUserByHandle(db, body?.handle ?? "");
    if (target === null) throw new RiffError("not-found", "No account with that handle.");

    // assignRole re-checks the actor and the last-admin rule. The check above is
    // for the error message; this one is the enforcement.
    return json({
      user: assignRole(db, {
        actorId: actor.id,
        targetId: target.id,
        role: body?.role ?? "member",
      }),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
