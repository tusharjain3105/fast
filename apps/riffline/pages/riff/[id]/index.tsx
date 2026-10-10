import { compute, For, Show, state } from "@fast/core";
import { url } from "@fast/core/client";

import { api } from "../../_ui/api";
import { Composer } from "../../_ui/composer";
import { RiffCard } from "../../_ui/riff-card";
import type { ReactionKindView, RiffView } from "../../_ui/types";

export const title = "Thread · Riffline";

interface ThreadResponse {
  riff: RiffView;
  replies: RiffView[];
}

export default function ThreadPage(params: { id?: string }) {
  const id = Number.parseInt(String(params.id ?? url.params.id ?? ""), 10);
  const riff = state<RiffView | null>(null);
  const replies = state<RiffView[]>([]);
  const kinds = state<ReactionKindView[]>([]);
  const missing = state(false);
  const now = Date.now();
  // '?quote=1' on the link opens the composer in quote mode rather than reply.
  const quoting = typeof window !== "undefined" && url.query.quote === "1";

  function load(): void {
    void api<ThreadResponse>(`/api/riffs/${id}`)
      .then((r) => {
        riff.value = r.riff;
        replies.value = r.replies;
      })
      .catch(() => {
        missing.value = true;
      });
  }

  if (typeof window !== "undefined" && Number.isInteger(id)) {
    load();
    void api<{ kinds: ReactionKindView[] }>("/api/reaction-kinds")
      .then((r) => {
        kinds.value = r.kinds;
      })
      .catch(() => {});
  }

  return (
    <div>
      <p className="page-sub">
        <a href="/">← Back to the feed</a>
      </p>

      <Show
        when={compute(() => !missing.value)}
        fallback={
          (
            <p className="empty" data-testid="no-such-riff">
              That riff does not exist.
            </p>
          ) as Node
        }
      >
        <Show when={compute(() => riff.value !== null)}>
          <div data-testid="thread-root">
            {compute(() =>
              riff.value === null
                ? (document.createComment("") as unknown as Node)
                : RiffCard({ riff: riff.value, kinds: kinds.value, now }),
            )}
          </div>
        </Show>

        <Composer
          placeholder={quoting ? "Add your take" : "Write a reply"}
          parentId={quoting ? null : id}
          quotedId={quoting ? id : null}
          submitLabel={quoting ? "Quote" : "Reply"}
          onPosted={() => load()}
        />

        <h2 className="page-title" style={{ fontSize: "17px", marginTop: "22px" }}>
          {compute(() => `${replies.value.length} repl${replies.value.length === 1 ? "y" : "ies"}`)}
        </h2>

        <div className="thread-line">
          <For each={replies}>
            {(reply: RiffView) =>
              (<RiffCard key={reply.id} riff={reply} kinds={kinds.value} now={now} />) as Node
            }
          </For>
        </div>
      </Show>
    </div>
  );
}
