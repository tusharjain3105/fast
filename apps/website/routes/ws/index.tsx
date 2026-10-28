import { defineSocket } from "@fast/core";
import { channel, For, state } from "@fast/core/client";

export const socket = defineSocket({
  open(ws) {
    ws.join("chat-room");
  },
  message(ws, message) {
    const event = message as { event?: string; data?: { text?: string } } | null;
    if (typeof event !== "object" || event === null || event.event !== "chat:message") return;
    ws.broadcast("chat-room", {
      event: "chat:message",
      data: { text: event.data?.text ?? "", userId: "server-echo" },
    });
  },
});

export const title = "WebSockets";

export default function WsPage() {
  const messages = state<{ text: string; userId: string }[]>([]);
  const input = state("");

  const ws = channel<{
    send: { "chat:message": { text: string } };
    receive: { "chat:message": { text: string; userId: string } };
  }>("/ws");

  ws.on("chat:message", (msg: { text: string; userId: string }) => {
    messages.value = [...messages.value, msg];
  });

  const isConnected = ws.connected;

  function sendMessage() {
    if (input.value.trim()) {
      ws.send("chat:message", { text: input.value });
      messages.value = [...messages.value, { text: input.value, userId: "me" }];
      input.value = "";
    }
  }

  return (
    <div style={{ padding: "2rem", fontFamily: "sans-serif" }}>
      <h1>WebSocket Demo</h1>
      <div style={{ marginBottom: "1rem" }}>
        Status:{" "}
        <span style={{ color: isConnected.value ? "green" : "red" }}>
          {isConnected.value ? "Connected" : "Disconnected"}
        </span>
      </div>

      <div
        style={{
          border: "1px solid #ccc",
          height: "300px",
          overflowY: "auto",
          padding: "1rem",
          marginBottom: "1rem",
        }}
      >
        <For each={messages}>
          {(msg: { text: string; userId: string }) => (
            <div style={{ marginBottom: "0.5rem" }}>
              <strong>{msg.userId}:</strong> {msg.text}
            </div>
          )}
        </For>
      </div>

      <div style={{ display: "flex", gap: "0.5rem" }}>
        <input
          type="text"
          bind:value={input}
          onKeyDown={(e: KeyboardEvent) => e.key === "Enter" && sendMessage()}
          placeholder="Type a message..."
          style={{ flex: 1, padding: "0.5rem" }}
        />
        <button type="button" onClick={sendMessage} style={{ padding: "0.5rem 1rem" }}>
          Send
        </button>
      </div>
    </div>
  );
}
