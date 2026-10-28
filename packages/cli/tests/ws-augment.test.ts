import { describe, expect, it } from "bun:test";

import { safeInvoke } from "../src/ws-augment";

describe("safeInvoke", () => {
  it("returns the handler's result when it succeeds", async () => {
    expect(await safeInvoke("open", () => "fine")).toBe("fine");
  });

  it("swallows a synchronous throw so one bad handler cannot stop the server", async () => {
    // This is the whole point: an exception thrown inside a user's ws.ts open()
    // used to propagate out of Bun's async websocket callback as an unhandled
    // rejection and take the dev server down with it.
    const errors: unknown[] = [];
    await safeInvoke(
      "open",
      () => {
        throw new Error("handler blew up");
      },
      (e) => errors.push(e),
    );
    expect(errors).toHaveLength(1);
  });

  it("swallows a rejected promise the same way", async () => {
    const errors: unknown[] = [];
    await safeInvoke(
      "message",
      () => Promise.reject(new Error("async boom")),
      (e) => errors.push(e),
    );
    expect(errors).toHaveLength(1);
  });

  it("reports the lifecycle name with the error", async () => {
    let seen = "";
    await safeInvoke(
      "close",
      () => {
        throw new Error("x");
      },
      (_e, phase) => {
        seen = phase;
      },
    );
    expect(seen).toBe("close");
  });
});
