import { compute, Show, state } from "@fast/core";

import { MAX_RIFF_LENGTH } from "../../domain/limits";
import { post, RequestFailed } from "./api";
import { type MaybeReactive, readOr } from "./reactive";
import { viewer } from "./session";
import type { RiffView } from "./types";

export interface ComposerProps {
  placeholder?: MaybeReactive<string | undefined>;
  parentId?: MaybeReactive<number | null | undefined>;
  quotedId?: MaybeReactive<number | null | undefined>;
  submitLabel?: MaybeReactive<string | undefined>;
  onPosted?: (riff: RiffView) => void;
}

/**
 * The write box.
 *
 * The character count is computed from code points, matching the server's
 * limit: counting `.length` would let someone paste 300 emoji, see "300/500",
 * and get a 400 back.
 */
export function Composer(props: ComposerProps): Node {
  const placeholder = readOr(props.placeholder, "What are you riffing on?");
  const submitLabel = readOr(props.submitLabel, "Riff");
  const parentId = readOr(props.parentId, null);
  const quotedId = readOr(props.quotedId, null);
  const onPosted = props.onPosted;

  const text = state("");
  const busy = state(false);
  const error = state<string | null>(null);

  const used = compute(() => [...text.value.trim()].length);
  const over = compute(() => used.value > MAX_RIFF_LENGTH);
  const canPost = compute(() => used.value > 0 && !over.value && !busy.value);

  async function submit(): Promise<void> {
    if (!canPost.value) return;
    busy.value = true;
    error.value = null;
    try {
      const result = await post<{ riff: RiffView }>("/api/riffs", {
        body: text.value,
        parentId,
        quotedId,
      });
      text.value = "";
      onPosted?.(result.riff);
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not post that.";
    } finally {
      busy.value = false;
    }
  }

  return (
    <div className="card composer" data-testid="composer">
      <Show
        when={compute(() => viewer.user !== null)}
        fallback={
          (
            <p className="page-sub" style={{ margin: 0 }}>
              <a href="/login">Sign in</a> to post a riff.
            </p>
          ) as Node
        }
      >
        <textarea
          rows={3}
          data-testid="composer-input"
          placeholder={placeholder}
          value={text}
          onInput={(e: InputEvent) => {
            text.value = (e.target as HTMLTextAreaElement).value;
          }}
          onKeyDown={(e: KeyboardEvent) => {
            // Ctrl/Cmd+Enter posts, the convention every writing box uses.
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void submit();
          }}
        />
        <div className="composer-foot">
          <Show when={compute(() => viewer.user?.bannedAt != null)}>
            <span className="riff-time" data-testid="banned-notice">
              Your account is suspended, so posting is off.
            </span>
          </Show>
          <span
            className={compute(() => (over.value ? "counter over" : "counter"))}
            data-testid="composer-counter"
          >
            {compute(() => `${used.value}/${MAX_RIFF_LENGTH}`)}
          </span>
          <button
            type="button"
            className="btn"
            data-testid="composer-submit"
            disabled={compute(() => !canPost.value)}
            onClick={submit}
          >
            {submitLabel}
          </button>
        </div>
        <Show when={compute(() => error.value !== null)}>
          <p
            className="notice notice-error"
            data-testid="composer-error"
            style={{ marginTop: "10px" }}
          >
            {compute(() => error.value ?? "")}
          </p>
        </Show>
      </Show>
    </div>
  );
}
