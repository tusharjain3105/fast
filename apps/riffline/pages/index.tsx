import { compute, query } from "@fast/core";

import type { FeedPayload } from "../lib/ssr-load";
import { loadFeedPayload } from "../lib/ssr-load";
import { Feed } from "./_ui/feed";

export const title = "Riffline";

// Exported at module scope so the SSR pipeline awaits `_ssrPromise` before
// rendering. The payload is the public feed on purpose - see loadFeedPayload().
export const homeFeed = query<FeedPayload>(() => loadFeedPayload({ scope: "discover" }), {
  // The key hands the server's result to the browser through the page's
  // hydration state. Without it the client starts empty and renders a
  // shorter tree than the server did, which shifts every hydration id after
  // it and leaves the layout's handlers bound to nothing.
  key: "home-feed",
});

export default function Home() {
  const payload = compute<FeedPayload>(() => homeFeed.data.value ?? { riffs: [], kinds: [] });

  return (
    <div>
      <h1 className="page-title">Your feed</h1>
      <p className="page-sub">
        Ranked by what people are reacting to, with room kept for riffs posted in the last hour.
      </p>
      <Feed
        scope="home"
        initial={payload.value.riffs}
        kinds={payload.value.kinds}
        showComposer
        emptyMessage="Follow a few people or a hashtag and this fills up. Try Discover."
      />
    </div>
  );
}
