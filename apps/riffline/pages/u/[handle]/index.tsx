import { compute, Show, state } from "@fast/core";
import { url } from "@fast/core/client";

import { api, del, post, RequestFailed } from "../../_ui/api";
import { Feed } from "../../_ui/feed";
import { viewer } from "../../_ui/session";

export const title = (params: { handle?: string }) => `@${params.handle ?? ""} · Riffline`;

interface FollowState {
  following: boolean;
  counts: { followers: number; following: number };
}

interface ProfileRiffs {
  riffs: { authorId: number; authorDisplayName: string; authorHandle: string }[];
}

export default function ProfilePage(params: { handle?: string }) {
  const handle = String(params.handle ?? url.params.handle ?? "").toLowerCase();
  const follow = state<FollowState>({ following: false, counts: { followers: 0, following: 0 } });
  const displayName = state(handle);
  const authorId = state<number | undefined>(undefined);
  const error = state<string | null>(null);
  const missing = state(false);

  if (typeof window !== "undefined" && handle !== "") {
    void api<FollowState>(`/api/follow/user/${encodeURIComponent(handle)}`)
      .then((r) => {
        follow.value = r;
      })
      .catch((e: unknown) => {
        // A 404 here means the handle does not exist, which is a real page
        // state rather than a failed request to retry.
        if (e instanceof RequestFailed && e.status === 404) missing.value = true;
      });

    // The author id comes from the first riff rather than a separate profile
    // endpoint: the feed already carries it, and one request beats two.
    void api<ProfileRiffs>(`/api/riffs?scope=discover`)
      .then((r) => {
        const match = r.riffs.find((x) => x.authorHandle === handle);
        if (match !== undefined) {
          authorId.value = match.authorId;
          displayName.value = match.authorDisplayName;
        }
      })
      .catch(() => {});
  }

  async function toggleFollow(): Promise<void> {
    error.value = null;
    const path = `/api/follow/user/${encodeURIComponent(handle)}`;
    try {
      follow.value = follow.value.following
        ? await del<FollowState>(path)
        : await post<FollowState>(path);
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not update that follow.";
    }
  }

  const isSelf = compute(() => viewer.user?.handle === handle);

  return (
    <div>
      <Show
        when={compute(() => !missing.value)}
        fallback={
          (
            <p className="empty" data-testid="no-such-user">
              No account with that handle.
            </p>
          ) as Node
        }
      >
        <div className="profile-head">
          <span className="avatar">{compute(() => (handle[0] ?? "?").toUpperCase())}</span>
          <div>
            <h1 className="page-title" data-testid="profile-name" style={{ margin: 0 }}>
              {compute(() => displayName.value)}
            </h1>
            <span className="riff-handle">@{handle}</span>
          </div>
          <span className="spacer" />
          <Show when={compute(() => viewer.user !== null && !isSelf.value)}>
            <button type="button" className="pill" data-testid="follow-user" onClick={toggleFollow}>
              {compute(() => (follow.value.following ? "Following" : "Follow"))}
            </button>
          </Show>
        </div>

        <div className="stat-row">
          <span>
            <b data-testid="follower-count">
              {compute(() => String(follow.value.counts.followers))}
            </b>{" "}
            followers
          </span>
          <span>
            <b data-testid="following-count">
              {compute(() => String(follow.value.counts.following))}
            </b>{" "}
            following
          </span>
        </div>

        <Show when={compute(() => error.value !== null)}>
          <p className="notice notice-error">{compute(() => error.value ?? "")}</p>
        </Show>

        <Show when={compute(() => authorId.value !== undefined)}>
          <Feed scope="author" authorId={authorId.value} emptyMessage="No riffs yet." />
        </Show>
      </Show>
    </div>
  );
}
