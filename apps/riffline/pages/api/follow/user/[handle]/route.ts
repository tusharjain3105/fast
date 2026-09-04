import { RiffError } from "../../../../../domain/errors";
import { followCounts, followUser, isFollowing, unfollowUser } from "../../../../../domain/follows";
import { can } from "../../../../../domain/rbac";
import { findUserByHandle } from "../../../../../domain/users";
import { requireUser, toActor } from "../../../../../lib/auth";
import { db } from "../../../../../lib/db";
import { errorResponse, json } from "../../../../../lib/http";

function target(handle: string) {
  const user = findUserByHandle(db, handle);
  if (user === null) throw new RiffError("not-found", "No account with that handle.");
  return user;
}

export async function POST({ request, params }: { request: Request; params: { handle: string } }) {
  try {
    const user = await requireUser(request);
    if (!can(toActor(user), "follow:create")) {
      throw new RiffError("forbidden", "Your account cannot follow right now.");
    }
    const followee = target(params.handle);
    followUser(db, user.id, followee.id);
    return json({ following: true, counts: followCounts(db, followee.id) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE({
  request,
  params,
}: {
  request: Request;
  params: { handle: string };
}) {
  try {
    const user = await requireUser(request);
    const followee = target(params.handle);
    unfollowUser(db, user.id, followee.id);
    return json({ following: false, counts: followCounts(db, followee.id) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET({ request, params }: { request: Request; params: { handle: string } }) {
  try {
    const followee = target(params.handle);
    const { currentUser } = await import("../../../../../lib/auth");
    const user = await currentUser(request);
    return json({
      following: user === null ? false : isFollowing(db, user.id, followee.id),
      counts: followCounts(db, followee.id),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
