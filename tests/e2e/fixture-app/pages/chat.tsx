import { compute, defineSocket, error, socket as openSocket, type StandardSchemaV1 } from "@fast/core";

// One URL, three audiences: the page, GET as JSON, and a socket.

interface ChatLine {
  from: string;
  text: string;
}

const incoming: StandardSchemaV1<{ text: string }> = {
  "~standard": {
    version: 1,
    vendor: "fixture",
    validate(value) {
      const text = (value as { text?: unknown } | null)?.text;
      return typeof text === "string" ? { value: { text } } : { issues: [{ message: "text must be a string" }] };
    },
  },
};

export function GET(): { room: string } {
  return { room: "chat" };
}

export const socket = defineSocket({
  receive: incoming,
  upgrade({ request }) {
    if (new URL(request.url).searchParams.get("token") !== "ok") throw error(401, "Sign in to chat");
    return { name: "guest" };
  },
  open(ws) {
    ws.join("chat");
  },
  message(ws, message) {
    ws.broadcastAll("chat", { from: ws.data.name, text: message.text });
  },
});

export default function ChatPage(): Node {
  const chat = openSocket("/chat", { query: { token: "ok" } });
  const line = compute(() => {
    const last = chat.last.value as ChatLine | undefined;
    return last === undefined ? "" : `${last.from}: ${last.text}`;
  });
  return (
    <section>
      <p data-testid="chat-status">{compute(() => chat.status.value)}</p>
      <p data-testid="chat-last">{line}</p>
      <button type="button" data-testid="chat-send" onClick={() => chat.send({ text: "hello" })}>
        Send
      </button>
    </section>
  ) as Node;
}
