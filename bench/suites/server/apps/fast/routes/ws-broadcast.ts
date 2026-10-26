import { defineSocket } from "@fast/core";

const ROOM = "bench";

// Every client joins one room; a message from any of them reaches all, the sender included.
export const socket = defineSocket({
  open(ws) {
    ws.join(ROOM);
  },
  message(ws, message) {
    ws.broadcastAll(ROOM, message);
  },
});
