// apps/website/pages/ws/ws.ts
interface WsContext {
  ws: {
    join(room: string): void;
    broadcast(room: string, data: string): void;
  };
  data?: string;
}

export const open = ({ ws }: WsContext) => {
  ws.join("chat-room");
  console.log("[ws] client joined chat-room");
};

export const message = ({ ws, data }: WsContext) => {
  try {
    const event = JSON.parse(data ?? "");
    if (event.event === "chat:message") {
      console.log("[ws] message received:", event.data.text);
      ws.broadcast(
        "chat-room",
        JSON.stringify({
          event: "chat:message",
          data: {
            text: event.data.text,
            userId: "server-echo",
          },
        }),
      );
    }
  } catch (err) {
    console.error("[ws] failed to process message:", err);
  }
};

export const close = () => {
  console.log("[ws] client left");
};
