// A socket route, so the production suite can check an upgrade succeeds in a
// built app and the socket hears from the server.
import { defineSocket } from "@fast/core";

export const socket = defineSocket({
  open(ws) {
    ws.send({ event: "hello", data: { from: "fixture" } });
  },
});
