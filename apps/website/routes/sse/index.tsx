import { For, state, store } from "@fast/core";
import { live } from "@fast/core/client";

interface Message {
  message: string;
  count: number;
}

export const title = "Server-sent events";

export default function SSEPage() {
  const messages = store<{ messages: Message[] }>({ messages: [] });
  const status = state("Connecting...");

  const onMount = () => {
    const stream = live("/api/events");

    const unsub = stream.on("message", (data: unknown) => {
      messages.messages.push(data as Message);
    });

    const unsubState = stream.state.subscribe((val) => {
      if (val === "open") status.value = "Connected (Receiving Events)";
      else if (val === "connecting") status.value = "Connecting...";
      else if (val === "closed") status.value = "Disconnected / Error";
    });

    return () => {
      unsub();
      unsubState();
      stream.close();
    };
  };

  return (
    <div
      style={{
        padding: "2rem",
        fontFamily: "system-ui",
        background: "#0f172a",
        color: "white",
        minHeight: "100vh",
      }}
      onMount={onMount}
    >
      <h1 style={{ color: "#38bdf8" }}>Server-Sent Events (SSE) Showcase</h1>
      <p style={{ color: "#94a3b8" }}>
        Status: <span style={{ fontWeight: "bold" }}>{status}</span>
      </p>

      <div style={{ marginTop: "2rem" }}>
        <h2
          style={{ fontSize: "1.2rem", borderBottom: "1px solid #334155", paddingBottom: "0.5rem" }}
        >
          Live Stream (Last 10 events)
        </h2>
        <div style={{ marginTop: "1rem" }}>
          <For each={messages.messages.slice(-10)}>
            {(msg: Message) => (
              <div
                style={{
                  background: "#1e293b",
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  marginBottom: "0.5rem",
                  borderLeft: "4px solid #38bdf8",
                  animation: "slideIn 0.3s ease-out",
                }}
              >
                <div style={{ fontWeight: "bold", color: "#38bdf8" }}>Event #{msg.count}</div>
                <div style={{ color: "#e2e8f0" }}>{msg.message}</div>
              </div>
            )}
          </For>
        </div>
      </div>

      <style>{`
        @keyframes slideIn {
          from { opacity: 0; transform: translateX(-10px); }
          to { opacity: 1; transform: translateX(0); }
        }
      `}</style>
    </div>
  );
}
