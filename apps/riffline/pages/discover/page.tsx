import { compute, query } from "@fast/core";

import type { FeedPayload } from "../../lib/ssr-load";
import { loadFeedPayload } from "../../lib/ssr-load";
import { Feed } from "../_ui/feed";

export const title = "Discover - Riffline";

export const discoverFeed = query<FeedPayload>(() => loadFeedPayload({ scope: "discover" }), {
  // The key hands the server's result to the browser through the page's
  // hydration state. Without it the client starts empty and renders a
  // shorter tree than the server did, which shifts every hydration id after
  // it and leaves the layout's handlers bound to nothing.
  key: "discover-feed",
});

export default function Discover() {
  const payload = compute<FeedPayload>(() => discoverFeed.data.value ?? { riffs: [], kinds: [] });

  return (
    <div>
      <h1 className="page-title">Discover</h1>
      <p className="page-sub">
        Everything on Riffline, ranked. The number on each card is its score, so you can see the
        ordering rather than guess at it.
      </p>
      <Feed
        scope="discover"
        initial={payload.value.riffs}
        kinds={payload.value.kinds}
        showScore
        showComposer
        emptyMessage="Nobody has posted yet. Be first."
      />
    </div>
  );
}
