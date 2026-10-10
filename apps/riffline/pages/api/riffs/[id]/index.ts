import { RiffError } from "../../../../domain/errors";
import { can } from "../../../../domain/rbac";
import { reactionCounts, viewerReaction } from "../../../../domain/reactions";
import {
  editRiff,
  getRiff,
  hashtagsFor,
  listReplies,
  softDeleteRiff,
} from "../../../../domain/riffs";
import { currentUser, requireUser, toActor } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { publishRiffEvent } from "../../../../lib/events";
import { errorResponse, json } from "../../../../lib/http";

function riffId(params: { id: string }): number {
  const id = Number.parseInt(params.id, 10);
  // A path segment is a string. Without this, '/api/riffs/abc' reaches SQLite
  // as NaN and quietly matches nothing instead of answering 404.
  if (!Number.isInteger(id) || id <= 0) throw new RiffError("not-found", "No such riff.");
  return id;
}

export async function GET({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const id = riffId(params);
    const riff = getRiff(db, id);
    if (riff === null) throw new RiffError("not-found", "No such riff.");

    const user = await currentUser(request);
    return json({
      riff: {
        ...riff,
        hashtags: hashtagsFor(db, id),
        reactions: reactionCounts(db, id),
        viewerReaction: user === null ? null : viewerReaction(db, id, user.id),
        quoted: riff.quotedId === null ? null : getRiff(db, riff.quotedId),
      },
      replies: listReplies(db, id),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH({
  request,
  params,
  body,
}: {
  request: Request;
  params: { id: string };
  body?: { body?: string };
}) {
  try {
    const id = riffId(params);
    const user = await requireUser(request);
    const existing = getRiff(db, id);
    if (existing === null) throw new RiffError("not-found", "No such riff.");

    if (
      !can(toActor(user), "riff:edit", {
        authorId: existing.authorId,
        deletedAt: existing.deletedAt,
      })
    ) {
      throw new RiffError("forbidden", "You can only edit your own riffs.");
    }

    return json({ riff: editRiff(db, id, body?.body ?? "") });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const id = riffId(params);
    const user = await requireUser(request);
    const existing = getRiff(db, id);
    if (existing === null) throw new RiffError("not-found", "No such riff.");

    if (
      !can(toActor(user), "riff:delete", {
        authorId: existing.authorId,
        deletedAt: existing.deletedAt,
      })
    ) {
      throw new RiffError("forbidden", "You can only delete your own riffs.");
    }

    softDeleteRiff(db, id);
    await publishRiffEvent({ type: "riff:deleted", id });
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
