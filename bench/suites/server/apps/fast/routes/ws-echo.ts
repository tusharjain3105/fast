import { defineSocket } from "@fast/core";

// Replies with the message it got: Fast parses the JSON frame and sends it back as JSON.
export const socket = defineSocket({
  message(ws, message) {
    ws.send(message);
  },
});
