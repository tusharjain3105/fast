import { defineSocket } from "@fast/core";

export const socket = defineSocket({
  open(ws) {
    ws.send({ hello: "guarded" });
  },
});
