import { compute, For, state } from "@fast/core";

import { cx } from "../cx";
import { inputClass } from "../primitives";
import { Button } from "../primitives/button";
import { read } from "../read";

export interface ThreadMessage {
  id: number;
  authorRole: "passenger" | "staff" | "system";
  body: string;
  at: number;
}

const TIME = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const AUTHOR: Record<ThreadMessage["authorRole"], string> = {
  passenger: "Passenger",
  staff: "Rail operator",
  system: "rail-connect",
};

/** A dispute's messages; bodies are text nodes, so markup a person typed shows as typed. */
export function MessageList(props: {
  messages: readonly ThreadMessage[] | { readonly value: readonly ThreadMessage[] };
  me: ThreadMessage["authorRole"];
}): Node {
  return (
    <ol className="grid gap-3" aria-label="Messages">
      <For each={compute(() => read(props.messages))}>
        {(message: ThreadMessage) => {
          const mine = message.authorRole === read(props.me);
          return (
            <li
              key={String(message.id)}
              data-testid="dispute-message"
              className={cx(
                "grid max-w-[85%] gap-1",
                mine ? "justify-self-end" : "justify-self-start",
              )}
            >
              <span className={cx("text-xs text-muted", mine ? "text-right" : "")}>
                {mine ? "You" : AUTHOR[message.authorRole]} · {TIME.format(message.at)}
              </span>
              <p
                className={cx(
                  "whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm",
                  mine ? "bg-action text-action-ink" : "bg-sunken",
                )}
              >
                {message.body}
              </p>
            </li>
          );
        }}
      </For>
    </ol>
  ) as Node;
}

/** A message box; `send` answers with an error to show, or null once sent. */
export function Composer(props: {
  placeholder: string;
  action: string;
  send: (text: string) => Promise<string | null>;
}): Node {
  const text = state("");
  const busy = state(false);
  const problem = state("");
  async function submit(): Promise<void> {
    if (text.value.trim() === "" || busy.value) return;
    busy.value = true;
    try {
      const error = await props.send(text.value);
      problem.value = error ?? "";
      if (error === null) text.value = "";
    } catch (cause) {
      problem.value = cause instanceof Error ? cause.message : "Not sent.";
    } finally {
      busy.value = false;
    }
  }
  return (
    <form
      className="grid gap-2"
      onSubmit={(event: Event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <textarea
        rows={3}
        aria-label={read(props.placeholder)}
        placeholder={read(props.placeholder)}
        className={inputClass}
        bind:value={text}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-wl" role="alert">
          {problem}
        </p>
        <Button
          type="submit"
          size="sm"
          disabled={compute(() => busy.value || text.value.trim() === "")}
        >
          {read(props.action)}
        </Button>
      </div>
    </form>
  ) as Node;
}
