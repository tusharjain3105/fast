import { RiffError } from "../../../../../domain/errors";
import { followedHashtags, followHashtag, unfollowHashtag } from "../../../../../domain/follows";
import { can } from "../../../../../domain/rbac";
import { requireUser, toActor } from "../../../../../lib/auth";
import { db } from "../../../../../lib/db";
import { errorResponse, json } from "../../../../../lib/http";

export async function POST({ request, params }: { request: Request; params: { tag: string } }) {
  try {
    const user = await requireUser(request);
    if (!can(toActor(user), "follow:create")) {
      throw new RiffError("forbidden", "Your account cannot follow right now.");
    }
    followHashtag(db, user.id, params.tag);
    return json({ following: true, tags: followedHashtags(db, user.id) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE({ request, params }: { request: Request; params: { tag: string } }) {
  try {
    const user = await requireUser(request);
    unfollowHashtag(db, user.id, params.tag);
    return json({ following: false, tags: followedHashtags(db, user.id) });
  } catch (error) {
    return errorResponse(error);
  }
}
