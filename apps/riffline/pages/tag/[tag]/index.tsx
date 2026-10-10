import { compute, Show, state } from "@fast/core";
import { url } from "@fast/core/client";

import { del, post, RequestFailed } from "../../_ui/api";
import { Feed } from "../../_ui/feed";
import { viewer } from "../../_ui/session";

export const title = (params: { tag?: string }) => `#${params.tag ?? ""} - Riffline`;

/**
 * A hashtag feed.
 *
 * This page loads client-side rather than through a module-level query(): the
 * tag comes from the URL, and a module-level query is created once when the
 * module loads, so it would pin whichever tag happened to be visited first.
 */
export default function TagPage(params: { tag?: string }) {
  const tag = String(params.tag ?? url.params.tag ?? "").toLowerCase();
  const following = state(false);
  const error = state<string | null>(null);

  async function toggleFollow(): Promise<void> {
    error.value = null;
    const path = `/api/follow/tag/${encodeURIComponent(tag)}`;
    try {
      const result = following.value
        ? await del<{ following: boolean }>(path)
        : await post<{ following: boolean }>(path);
      following.value = result.following;
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not update that follow.";
    }
  }

  return (
    <div>
      <h1 className="page-title" data-testid="tag-title">
        #{tag}
      </h1>
      <p className="page-sub">
        <Show when={compute(() => viewer.user !== null)}>
          <button type="button" className="pill" data-testid="follow-tag" onClick={toggleFollow}>
            {compute(() => (following.value ? "Following" : "Follow this tag"))}
          </button>
        </Show>
      </p>

      <Show when={compute(() => error.value !== null)}>
        <p className="notice notice-error">{compute(() => error.value ?? "")}</p>
      </Show>

      <Feed scope="tag" tag={tag} emptyMessage="No riffs carry this tag yet." />
    </div>
  );
}
