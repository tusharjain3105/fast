// WebSocket at /live - the two-way half of realtime.
//
// SSE (/api/stream) carries server-to-client events. This carries what only a
// socket can: who is here and who is typing, which are per-connection facts the
// server cannot derive from a database write.
import { defineSocket, publish } from "@fast/core";

import { subscribeRiffEvents } from "../lib/events";

const ROOM = "riffline";

interface LiveMessage {
  event?: string;
  data?: { handle?: string };
}

/** Viewers currently connected, published on every join and leave. */
let viewers = 0;

// Subscribed on first connection. publish() reaches the room without holding a
// socket, which is what used to need a Set of live wrappers.
let bridge: Promise<() => Promise<void>> | null = null;
function ensureBridge(): void {
  bridge ??= subscribeRiffEvents((event) => {
    publish(ROOM, { event: event.type, data: event });
  });
}

export const socket = defineSocket({
  open(ws) {
    ensureBridge();
    ws.join(ROOM);
    viewers += 1;
    publish(ROOM, { event: "presence:count", data: { viewers } });
  },
  message(ws, message) {
    if (typeof message !== "object" || message === null) return;
    const parsed = message as LiveMessage;
    if (parsed.event !== "typing:start" && parsed.event !== "typing:stop") return;
    ws.broadcast(ROOM, { event: parsed.event, data: { handle: parsed.data?.handle ?? "someone" } });
  },
  close() {
    // Never below zero: a close can arrive for a socket that failed to open.
    viewers = Math.max(0, viewers - 1);
    publish(ROOM, { event: "presence:count", data: { viewers } });
  },
});
