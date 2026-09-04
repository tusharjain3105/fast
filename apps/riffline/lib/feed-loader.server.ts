import { type FeedScope, loadFeed } from "../domain/feed";
import { FEED_PAGE_SIZE } from "../domain/limits";
import { activeReactionKinds } from "../domain/reactions";
import type { ReactionKindView, RiffView } from "../pages/_ui/types";
// Server-only half of the isomorphic feed loader.
//
// `ssr-load.ts` has to run on both sides: it decides whether to read SQLite or
// call the API. That makes it a client module, and a static import of the feed
// layer from there pulls every query in this app into the browser bundle.
// The driver is stubbed, so the SQL is inert, but the schema is not something
// to publish: table names, column names and the shape of the auth queries.
//
// Behind the `.server` marker the whole thing is replaced with stand-ins in the
// client build, so nothing here is ever emitted.
import { cache } from "./cache";
import { db } from "./db";

export interface FeedPayload {
  riffs: RiffView[];
  kinds: ReactionKindView[];
}

export async function loadFeedPayloadOnServer(args: {
  scope: FeedScope;
  tag?: string;
  authorId?: number;
  limit?: number;
}): Promise<FeedPayload> {
  const riffs = await loadFeed(db, cache, {
    scope: args.scope,
    tag: args.tag,
    authorId: args.authorId,
    limit: args.limit ?? FEED_PAGE_SIZE,
  });
  return { riffs: riffs as unknown as RiffView[], kinds: activeReactionKinds(db) };
}
