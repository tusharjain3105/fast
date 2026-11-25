import { describe, expect, it } from "bun:test";

import { splitKeys } from "../prompt-input";

describe("splitKeys(): one entry per keypress", () => {
  it("keeps arrow keys whole and splits plain characters", () => {
    expect(splitKeys("\x1b[B\n\x1b[Ay")).toEqual(["\x1b[B", "\n", "\x1b[A", "y"]);
  });

  it("CRLF: one Enter, so it cannot answer the next question too", () => {
    expect(splitKeys("\r\n\r")).toEqual(["\r\n", "\r"]);
  });

  it("keeps SS3 keys, CSI keys with parameters and meta keys whole", () => {
    expect(splitKeys("\x1bOA\x1b[1;5C\x1bb\x1b")).toEqual(["\x1bOA", "\x1b[1;5C", "\x1bb", "\x1b"]);
  });

  it("splits by character, not by UTF-16 unit", () => {
    expect(splitKeys("a⚡😀")).toEqual(["a", "⚡", "😀"]);
  });
});
