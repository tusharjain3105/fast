// WebSocket at /live - the two-way half of realtime.
//
// SSE (/api/stream) carries server-to-client events. This carries what only a
// socket can: who is here and who is typing, which are per-connection facts the
// server cannot derive from a database write.
//
// It also mirrors riff events onto the socket, because the framework gives a
// route handler no way to reach `server.publish`. Broadcasting is only
// reachable through a connected socket's `broadcast()`, so this module keeps
// the sockets it has and fans out through one of them.

import { subscribeRiffEvents } from "../../lib/events";

const ROOM = "riffline";

interface AugmentedWs {
  join(room: string): void;
  leave(room: string): void;
  /** Everyone else in the room. */
  broadcast(room: string, data: string): void;
  /** Everyone in the room, this socket included. */
  broadcastAll(room: string, data: string): void;
  send(data: string): number;
}

interface WsContext {
  ws: AugmentedWs;
  data?: string;
}

/**
 * Live sockets, kept so the event bridge has something to broadcast through.
 *
 * The CLI hands each callback a fresh wrapper around the same underlying
 * socket, so these are wrappers rather than identities; that is fine for
 * broadcast, which publishes to the room rather than to one peer.
 */
const sockets = new Set<AugmentedWs>();

/** Viewers currently connected, published on every join and leave. */
let viewers = 0;

function fanout(payload: unknown): void {
  const message = JSON.stringify(payload);
  // Any one socket will do, and it has to be broadcastAll: the event did not
  // come from that socket, it is only carrying it, so excluding it would drop
  // the message for one arbitrary reader. With no sockets connected there is
  // nobody to tell, which is not an error.
  for (const ws of sockets) {
    ws.broadcastAll(ROOM, message);
    return;
  }
}

// Subscribed once at module load. The CLI imports this file per event but
// module caching means that is the same module instance every time, so this
// does not stack up a new subscription per message.
let bridge: Promise<() => Promise<void>> | null = null;
function ensureBridge(): void {
  bridge ??= subscribeRiffEvents((event) => {
    fanout({ event: event.type, data: event });
  });
}

export const open = ({ ws }: WsContext): void => {
  ensureBridge();
  ws.join(ROOM);
  sockets.add(ws);
  viewers++;
  // broadcastAll reaches the joiner too, so no separate send() is needed.
  fanout({ event: "presence:count", data: { viewers } });
};

export const message = ({ ws, data }: WsContext): void => {
  let parsed: { event?: string; data?: { handle?: string } };
  try {
    parsed = JSON.parse(data ?? "");
  } catch {
    // A client sending junk is not worth dropping the connection over.
    return;
  }

  if (parsed.event === "typing:start" || parsed.event === "typing:stop") {
    ws.broadcast(
      ROOM,
      JSON.stringify({
        event: parsed.event,
        data: { handle: parsed.data?.handle ?? "someone" },
      }),
    );
  }
};

export const close = ({ ws }: WsContext): void => {
  sockets.delete(ws);
  // Never below zero: a close can arrive for a socket that failed to open.
  viewers = Math.max(0, viewers - 1);
  fanout({ event: "presence:count", data: { viewers } });
};
