import { RiffError } from "../../../domain/errors";
import { type FeedScope, loadFeed } from "../../../domain/feed";
import { extractHashtags } from "../../../domain/hashtags";
import { FEED_PAGE_SIZE } from "../../../domain/limits";
import { can } from "../../../domain/rbac";
import { createRiff } from "../../../domain/riffs";
import { currentUser, requireUser, toActor } from "../../../lib/auth";
import { cache } from "../../../lib/cache";
import { db } from "../../../lib/db";
import { publishRiffEvent } from "../../../lib/events";
import { errorResponse, json } from "../../../lib/http";

const SCOPES: readonly FeedScope[] = ["home", "discover", "tag", "author"];

function parseScope(raw: string | undefined): FeedScope {
  return SCOPES.includes(raw as FeedScope) ? (raw as FeedScope) : "home";
}

export async function GET({ request, query }: { request: Request; query: Record<string, string> }) {
  try {
    const user = await currentUser(request);
    const scope = parseScope(query.scope);
    // Clamped rather than trusted: `?limit=1000000` would score and hydrate the
    // whole table on every request.
    const limit = Math.min(
      Math.max(1, Number.parseInt(query.limit ?? "", 10) || FEED_PAGE_SIZE),
      FEED_PAGE_SIZE,
    );

    const riffs = await loadFeed(db, cache, {
      scope,
      viewerId: user?.id,
      tag: query.tag,
      authorId: query.authorId === undefined ? undefined : Number(query.authorId),
      limit,
    });
    return json({ riffs });
  } catch (error) {
    return errorResponse(error);
  }
}

interface CreateBody {
  body?: string;
  parentId?: number | null;
  quotedId?: number | null;
}

export async function POST({ request, body }: { request: Request; body?: CreateBody }) {
  try {
    const user = await requireUser(request);
    if (!can(toActor(user), "riff:create")) {
      throw new RiffError("forbidden", "Your account cannot post right now.");
    }

    const text = body?.body ?? "";
    const riff = createRiff(db, {
      authorId: user.id,
      body: text,
      parentId: body?.parentId ?? null,
      quotedId: body?.quotedId ?? null,
    });

    await publishRiffEvent(
      riff.parentId === null
        ? {
            type: "riff:new",
            id: riff.id,
            authorHandle: user.handle,
            hashtags: extractHashtags(riff.body),
          }
        : { type: "riff:reply", id: riff.id, parentId: riff.parentId },
    );

    return json({ riff }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
