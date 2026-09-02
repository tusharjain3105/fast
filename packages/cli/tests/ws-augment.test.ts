import { describe, expect, it, mock } from "bun:test";

import { augmentWs, safeInvoke } from "../src/ws-augment";

/**
 * Bun hands `ws.ts` handlers a ServerWebSocket, a class instance whose methods
 * live on the prototype. The augmentation used to build its return value with
 * object spread, which copies own enumerable properties only: every method a
 * handler would actually call (send, close, ping, subscribe) and every accessor
 * (data, readyState, remoteAddress) vanished, leaving just the three helpers
 * that were spread in alongside.
 */

class FakeServerWebSocket {
  readonly sent: string[] = [];
  readonly published: [string, string][] = [];
  readonly subscribed = new Set<string>();
  #closed = false;
  // An own property, to prove those survive too.
  data = { path: "/live" };

  send(message: string): number {
    this.sent.push(message);
    return message.length;
  }
  close(): void {
    this.#closed = true;
  }
  ping(): void {}
  subscribe(room: string): void {
    this.subscribed.add(room);
  }
  unsubscribe(room: string): void {
    this.subscribed.delete(room);
  }
  publish(room: string, data: string): number {
    this.published.push([room, data]);
    return 1;
  }
  get readyState(): number {
    return this.#closed ? 3 : 1;
  }
}

function make() {
  const raw = new FakeServerWebSocket();
  const publish = mock((_room: string, _data: string) => 1);
  return { raw, publish, ws: augmentWs(raw as never, { publish } as never) };
}

describe("augmentWs", () => {
  it("keeps prototype methods reachable", () => {
    const { ws, raw } = make();
    expect(typeof ws.send).toBe("function");
    ws.send("hello");
    expect(raw.sent).toEqual(["hello"]);
  });

  it("keeps close reachable and bound to the real socket", () => {
    const { ws, raw } = make();
    ws.close();
    expect(raw.readyState).toBe(3);
  });

  it("exposes accessors defined on the prototype", () => {
    const { ws } = make();
    expect(ws.readyState).toBe(1);
  });

  it("exposes own properties such as data", () => {
    const { ws } = make();
    expect(ws.data).toEqual({ path: "/live" });
  });

  it("adds join, which subscribes to a room", () => {
    const { ws, raw } = make();
    ws.join("riffline");
    expect([...raw.subscribed]).toEqual(["riffline"]);
  });

  it("adds leave, which unsubscribes", () => {
    const { ws, raw } = make();
    ws.join("riffline");
    ws.leave("riffline");
    expect([...raw.subscribed]).toEqual([]);
  });

  it("broadcast excludes the sending socket", () => {
    // ws.publish() skips this socket; server.publish() does not. Getting these
    // the wrong way round makes a chat client render its own messages twice.
    const { ws, raw, publish } = make();
    ws.broadcast("riffline", "payload");
    expect(raw.published).toEqual([["riffline", "payload"]]);
    expect(publish).not.toHaveBeenCalled();
  });

  it("broadcastAll includes the sending socket", () => {
    // For relaying an event that did not come from this socket, which is the
    // only way a route handler can reach connected clients today.
    const { ws, raw, publish } = make();
    ws.broadcastAll("riffline", "payload");
    expect(publish).toHaveBeenCalledWith("riffline", "payload");
    expect(raw.published).toEqual([]);
  });

  it("does not let a method call lose its receiver", () => {
    // Destructuring a method off the socket is a normal thing to write, and it
    // must not throw on `this`.
    const { ws, raw } = make();
    const { send } = ws;
    send("detached");
    expect(raw.sent).toEqual(["detached"]);
  });
});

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
