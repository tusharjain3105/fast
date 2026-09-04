import { compute, For, Show, state } from "@fast/core";
import { live } from "@fast/core/client";

import { api } from "./api";
import { Composer } from "./composer";
import { type MaybeReactive, read, readOr } from "./reactive";
import { RiffCard } from "./riff-card";
import type { ReactionKindView, RiffView } from "./types";

export interface FeedProps {
  scope: MaybeReactive<"home" | "discover" | "tag" | "author">;
  /** Rows rendered on the server, so the first paint is not a spinner. */
  initial?: MaybeReactive<RiffView[] | undefined>;
  /** Server-rendered reaction palette; fetched after hydration when absent. */
  kinds?: MaybeReactive<ReactionKindView[] | undefined>;
  tag?: MaybeReactive<string | undefined>;
  authorId?: MaybeReactive<number | undefined>;
  showComposer?: MaybeReactive<boolean | undefined>;
  showScore?: MaybeReactive<boolean | undefined>;
  emptyMessage?: MaybeReactive<string | undefined>;
}

/**
 * A ranked list of riffs with realtime updates.
 *
 * New riffs arrive over SSE but do not splice themselves into the list: the
 * page shows a count and waits to be asked. Reordering under someone who is
 * mid-read is the single most irritating thing a live feed can do.
 */
export function Feed(props: FeedProps): Node {
  // Scope, tag and author identify which feed this is. They are fixed for the
  // life of a mounted feed, so they are read once rather than tracked.
  const scope = read(props.scope);
  const tag = readOr(props.tag, undefined);
  const authorId = readOr(props.authorId, undefined);
  const showComposer = readOr(props.showComposer, false);
  const showScore = readOr(props.showScore, false);
  const emptyMessage = readOr(props.emptyMessage, "Nothing here yet.");

  const riffs = state<RiffView[]>(readOr(props.initial, []));
  const kinds = state<ReactionKindView[]>(readOr(props.kinds, []));
  const pending = state(0);
  const connected = state(false);
  const loading = state(false);
  // One clock for every timestamp on the page, so the server's render and the
  // client's agree and hydration does not flag each one as changed.
  const now = Date.now();

  function feedUrl(): string {
    const params = new URLSearchParams({ scope });
    if (tag !== undefined) params.set("tag", tag);
    if (authorId !== undefined) params.set("authorId", String(authorId));
    return `/api/riffs?${params.toString()}`;
  }

  async function reload(): Promise<void> {
    loading.value = true;
    try {
      const result = await api<{ riffs: RiffView[] }>(feedUrl());
      riffs.value = result.riffs;
      pending.value = 0;
    } catch {
      // Keep whatever is on screen; a failed refresh should not blank the feed.
    } finally {
      loading.value = false;
    }
  }

  if (typeof window !== "undefined") {
    // Refresh once after hydration: the server-rendered rows are the public
    // feed, and a signed-in reader's personalised one differs.
    void reload();

    // The palette is server-rendered where it can be, and fetched here on the
    // pages whose data depends on the URL.
    if (kinds.value.length === 0) {
      void api<{ kinds: ReactionKindView[] }>("/api/reaction-kinds")
        .then((r) => {
          kinds.value = r.kinds;
        })
        .catch(() => {});
    }

    const stream = live("/api/stream");
    stream.on("riff:new", () => {
      pending.value++;
    });
    stream.on("riff:deleted", () => {
      void reload();
    });
    stream.connected.subscribe((value) => {
      connected.value = value;
    });
  }

  return (
    <div>
      <Show when={showComposer}>
        <Composer onPosted={() => void reload()} />
      </Show>

      <div className="status-strip">
        <span
          className={compute(() => (connected.value ? "live-dot on" : "live-dot"))}
          data-testid="live-dot"
        />
        <span data-testid="live-status">
          {compute(() => (connected.value ? "Live" : "Offline"))}
        </span>
        <Show when={loading}>
          <span>· refreshing</span>
        </Show>
      </div>

      <Show when={compute(() => pending.value > 0)}>
        <button
          type="button"
          className="new-banner"
          data-testid="new-riffs-banner"
          onClick={() => void reload()}
        >
          {compute(() => `Show ${pending.value} new riff${pending.value === 1 ? "" : "s"}`)}
        </button>
      </Show>

      <Show
        when={compute(() => riffs.value.length > 0)}
        fallback={
          (
            <p className="empty" data-testid="feed-empty">
              {emptyMessage}
            </p>
          ) as Node
        }
      >
        <For each={riffs}>
          {(riff: RiffView) =>
            (
              <RiffCard
                key={riff.id}
                riff={riff}
                kinds={kinds}
                now={now}
                showScore={showScore}
                onDeleted={() => {
                  riffs.value = riffs.value.filter((r) => r.id !== riff.id);
                }}
              />
            ) as Node
          }
        </For>
      </Show>
    </div>
  );
}
