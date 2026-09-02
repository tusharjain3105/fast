import { type FeedScope, loadFeed } from "../domain/feed";
import { FEED_PAGE_SIZE } from "../domain/limits";
import { activeReactionKinds } from "../domain/reactions";
import type { ReactionKindView, RiffView } from "../pages/_ui/types";
import { cache } from "./cache";
import { db } from "./db";

export interface FeedPayload {
  riffs: RiffView[];
  kinds: ReactionKindView[];
}

export interface LoadFeedArgs {
  scope: FeedScope;
  tag?: string;
  authorId?: number;
  limit?: number;
}

/**
 * The same feed, loaded the right way for wherever it is running.
 *
 * On the server it reads SQLite directly: a relative URL does not resolve
 * server-side, and self-fetching would mean the render waits on its own server.
 * In the browser it calls the API, because the bundled `bun:sqlite` is a stub
 * that returns nothing.
 *
 * The server side is deliberately anonymous. A page module's `query()` is
 * created once when the module loads, and outside dev the module is cached, so
 * whatever it resolves to is shared by every later request. Rendering a
 * personalised feed there would serve the first visitor's home timeline to
 * everyone. The signed-in feed is fetched again after hydration instead.
 */
export function loadFeedPayload(args: LoadFeedArgs): Promise<FeedPayload> {
  if (typeof window === "undefined") {
    return loadFeed(db, cache, {
      scope: args.scope,
      tag: args.tag,
      authorId: args.authorId,
      limit: args.limit ?? FEED_PAGE_SIZE,
    }).then((riffs) => ({
      riffs: riffs as unknown as RiffView[],
      kinds: activeReactionKinds(db),
    }));
  }

  const params = new URLSearchParams({ scope: args.scope });
  if (args.tag !== undefined) params.set("tag", args.tag);
  if (args.authorId !== undefined) params.set("authorId", String(args.authorId));

  return Promise.all([
    fetch(`/api/riffs?${params.toString()}`).then((r) => r.json()),
    fetch("/api/reaction-kinds").then((r) => r.json()),
  ]).then(([feed, kinds]) => ({
    riffs: (feed as { riffs: RiffView[] }).riffs,
    kinds: (kinds as { kinds: ReactionKindView[] }).kinds,
  }));
}
