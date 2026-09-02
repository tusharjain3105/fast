import { RiffError } from "../../../../../domain/errors";
import { can } from "../../../../../domain/rbac";
import { react, reactionCounts, unreact, viewerReaction } from "../../../../../domain/reactions";
import { requireUser, toActor } from "../../../../../lib/auth";
import { db } from "../../../../../lib/db";
import { publishRiffEvent } from "../../../../../lib/events";
import { errorResponse, json } from "../../../../../lib/http";

function riffId(params: { id: string }): number {
  const id = Number.parseInt(params.id, 10);
  if (!Number.isInteger(id) || id <= 0) throw new RiffError("not-found", "No such riff.");
  return id;
}

async function respond(id: number, userId: number): Promise<Response> {
  const counts = reactionCounts(db, id);
  await publishRiffEvent({ type: "riff:reaction", id, counts });
  return json({ reactions: counts, viewerReaction: viewerReaction(db, id, userId) });
}

export async function POST({
  request,
  params,
  body,
}: {
  request: Request;
  params: { id: string };
  body?: { kind?: string };
}) {
  try {
    const id = riffId(params);
    const user = await requireUser(request);
    if (!can(toActor(user), "reaction:create")) {
      throw new RiffError("forbidden", "Your account cannot react right now.");
    }

    const kind = body?.kind ?? "";
    // Tapping the reaction you already have takes it back, which is what the
    // button looks like it does.
    if (viewerReaction(db, id, user.id) === kind) {
      unreact(db, { riffId: id, userId: user.id });
      return await respond(id, user.id);
    }

    react(db, { riffId: id, userId: user.id, kind });
    return await respond(id, user.id);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const id = riffId(params);
    const user = await requireUser(request);
    unreact(db, { riffId: id, userId: user.id });
    return await respond(id, user.id);
  } catch (error) {
    return errorResponse(error);
  }
}
