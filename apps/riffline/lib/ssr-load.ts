import type { ReactionKindView, RiffView } from "../pages/_ui/types";

export interface FeedPayload {
  riffs: RiffView[];
  kinds: ReactionKindView[];
}

export interface LoadFeedArgs {
  scope: "home" | "discover" | "tag" | "author";
  tag?: string;
  authorId?: number;
  limit?: number;
}

/**
 * The same feed, loaded the right way for wherever it is running.
 *
 * On the server it reads SQLite directly: a relative URL does not resolve
 * server-side, and self-fetching would mean the render waits on its own server.
 * In the browser it calls the API.
 *
 * The server half sits behind a dynamic import of a `.server` module rather
 * than a static one. This file is a client module by necessity, and a static
 * import would pull the whole query layer into the browser bundle along with
 * it. The dynamic import is unreachable in the browser and is replaced with
 * stand-ins there regardless.
 *
 * The server side is deliberately anonymous. A page module's `query()` is
 * created once when the module loads, and outside dev the module is cached, so
 * whatever it resolves to is shared by every later request. Rendering a
 * personalised feed here would serve the first visitor's home timeline to
 * everyone. The signed-in feed is fetched again after hydration instead.
 */
export function loadFeedPayload(args: LoadFeedArgs): Promise<FeedPayload> {
  if (typeof window === "undefined") {
    return import("./feed-loader.server").then((m) => m.loadFeedPayloadOnServer(args));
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
