import { defineSocket } from "@fast/core";

// A socket whose open throws: the connection must drop with 1011, the server must not.
export const socket = defineSocket({
  open() {
    throw new Error("open failed on purpose");
  },
});
