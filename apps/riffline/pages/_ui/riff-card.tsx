import { compute, For, Show, state } from "@fast/core";

import { del, post, RequestFailed } from "./api";
import { type MaybeReactive, read, readOr } from "./reactive";
import { may, viewer } from "./session";
import { relativeTime } from "./time";
import type { ReactionKindView, RiffView } from "./types";

export interface RiffCardProps {
  riff: MaybeReactive<RiffView>;
  /** May still be loading when the card first renders, so it stays reactive. */
  kinds: MaybeReactive<ReactionKindView[]>;
  /** Rendered timestamps use one clock so the whole page agrees. */
  now: MaybeReactive<number>;
  showScore?: MaybeReactive<boolean | undefined>;
  onDeleted?: (id: number) => void;
}

/**
 * One riff.
 *
 * Reaction state is local to the card: tapping updates this card's counts from
 * the server's response rather than refetching the feed, so the page does not
 * reshuffle under the reader's finger.
 */
export function RiffCard(props: RiffCardProps): Node {
  // The riff itself is fixed once rendered: `For` rebuilds the card when the
  // row changes rather than mutating it in place.
  const riff = read(props.riff);
  const now = read(props.now);
  const showScore = readOr(props.showScore, false);
  const onDeleted = props.onDeleted;
  // The palette can arrive after the card, so this one stays live.
  const kinds = compute(() => read(props.kinds) ?? []);

  const counts = state<Record<string, number>>(riff.reactions ?? {});
  const mine = state<string | null>(riff.viewerReaction ?? null);
  const error = state<string | null>(null);
  const removed = state(false);
  const deleted = riff.deletedAt !== null;

  async function toggle(kind: string): Promise<void> {
    error.value = null;
    try {
      const result = await post<{
        reactions: Record<string, number>;
        viewerReaction: string | null;
      }>(`/api/riffs/${riff.id}/react`, { kind });
      counts.value = result.reactions;
      mine.value = result.viewerReaction;
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not save that reaction.";
    }
  }

  async function remove(): Promise<void> {
    try {
      await del(`/api/riffs/${riff.id}`);
      removed.value = true;
      onDeleted?.(riff.id);
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not delete that riff.";
    }
  }

  // A moderator sees the delete control on anyone's riff; an author only on
  // their own. This mirrors the server check, which is the one that counts.
  const canDelete = compute(
    () =>
      viewer.user !== null &&
      !removed.value &&
      !deleted &&
      (viewer.user.id === riff.authorId || may("riff:delete-any")),
  );

  return (
    <article className="card" data-testid="riff" data-riff-id={String(riff.id)}>
      <div className="riff-head">
        <a className="riff-name" href={`/u/${riff.authorHandle}`}>
          {riff.authorDisplayName}
        </a>
        <a className="riff-handle" href={`/u/${riff.authorHandle}`}>
          @{riff.authorHandle}
        </a>
        <span className="riff-time">· {relativeTime(riff.createdAt, now)}</span>
        <Show when={riff.editedAt !== null}>
          <span className="riff-time">· edited</span>
        </Show>
        <Show when={showScore && typeof riff.score === "number"}>
          <span className="score" data-testid="riff-score">
            {(riff.score ?? 0).toFixed(4)}
          </span>
        </Show>
      </div>

      <Show
        when={!deleted}
        fallback={
          (
            <p className="riff-body tombstone" data-testid="riff-tombstone">
              This riff was removed.
            </p>
          ) as Node
        }
      >
        <p className="riff-body">{riff.body}</p>
      </Show>

      <Show when={riff.quoted != null}>
        <div className="quoted" data-testid="quoted-riff">
          <div className="riff-head">
            <span className="riff-name">{riff.quoted?.authorDisplayName ?? ""}</span>
            <span className="riff-handle">@{riff.quoted?.authorHandle ?? ""}</span>
          </div>
          <Show
            when={riff.quoted?.deletedAt == null}
            fallback={(<p className="riff-body tombstone">This riff was removed.</p>) as Node}
          >
            <p className="riff-body">{riff.quoted?.body ?? ""}</p>
          </Show>
        </div>
      </Show>

      <Show when={(riff.hashtags?.length ?? 0) > 0}>
        <div className="tags">
          <For each={riff.hashtags ?? []}>
            {(tag: string) =>
              (
                <a className="tag" href={`/tag/${tag}`} key={tag}>
                  #{tag}
                </a>
              ) as Node
            }
          </For>
        </div>
      </Show>

      <div className="riff-actions">
        <For each={kinds}>
          {(kind: ReactionKindView) =>
            (
              <button
                type="button"
                className="chip"
                key={kind.kind}
                data-testid={`react-${kind.kind}`}
                aria-pressed={compute(() => (mine.value === kind.kind ? "true" : "false"))}
                title={kind.label}
                onClick={() => toggle(kind.kind)}
              >
                <span>{kind.emoji}</span>
                <span className="chip-count">
                  {compute(() => String(counts.value[kind.kind] ?? 0))}
                </span>
              </button>
            ) as Node
          }
        </For>

        <a className="chip" href={`/riff/${riff.id}`} data-testid="open-thread">
          💬 <span className="chip-count">{String(riff.replyCount ?? 0)}</span>
        </a>
        <a className="chip" href={`/riff/${riff.id}?quote=1`} data-testid="quote-riff">
          ❝ <span className="chip-count">{String(riff.quoteCount ?? 0)}</span>
        </a>

        <Show when={canDelete}>
          <button type="button" className="chip" data-testid="delete-riff" onClick={remove}>
            Delete
          </button>
        </Show>
      </div>

      <Show when={compute(() => error.value !== null)}>
        <p className="notice notice-error" data-testid="riff-error" style={{ marginTop: "10px" }}>
          {compute(() => error.value ?? "")}
        </p>
      </Show>
    </article>
  );
}
