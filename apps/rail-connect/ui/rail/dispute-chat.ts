import { compute, socket, state } from "@fast/core";

import type { ThreadMessage } from "./dispute-thread";

type Frame =
  | { type: "messages"; messages: ThreadMessage[]; status: string }
  | { type: "typing"; role: "passenger" | "staff" };

const TYPING_SHOWN_MS = 3_000;
const TYPING_SENT_EVERY_MS = 1_500;

/**
 * Joins a dispute's chat. New messages and status changes arrive through `onUpdate`; after a
 * dropped connection comes back, `onReconnect` reloads what was missed. The other side's
 * typing shows for a few seconds after their last keystroke.
 */
export function disputeChat(
  disputeId: string,
  me: "passenger" | "staff",
  onUpdate: (message: ThreadMessage, status: string) => void,
  onReconnect: () => Promise<unknown>,
): {
  live: { readonly value: boolean };
  otherTyping: { readonly value: boolean };
  typed: () => void;
} {
  const chat = socket("/disputes/[id]", { params: { id: disputeId } });
  const otherTyping = state(false);
  let typingTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSent = 0;
  let opened = false;

  chat.status.subscribe((status) => {
    if (status !== "open") return;
    if (opened) void onReconnect();
    opened = true;
  });

  chat.last.subscribe((value) => {
    const frame = value as Frame | undefined;
    if (frame === undefined) return;
    if (frame.type === "messages") {
      otherTyping.value = false;
      // A message ends a burst of typing: the next keystroke announces itself at once.
      lastSent = 0;
      for (const message of frame.messages) onUpdate(message, frame.status);
      return;
    }
    if (frame.role === me) return;
    otherTyping.value = true;
    if (typingTimer !== null) clearTimeout(typingTimer);
    typingTimer = setTimeout(() => (otherTyping.value = false), TYPING_SHOWN_MS);
  });

  return {
    live: compute(() => chat.status.value === "open"),
    otherTyping,
    typed(): void {
      const now = Date.now();
      if (now - lastSent < TYPING_SENT_EVERY_MS) return;
      lastSent = now;
      chat.send({ type: "typing" });
    },
  };
}
