import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { socket, socketUrl } from "../../src/socket/client";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  url: string;
  readyState = 0;
  sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  simulateMessage(data: string): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  simulateDrop(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close", { code: 1006 }));
  }
}

function latest(): MockWebSocket {
  return MockWebSocket.instances[MockWebSocket.instances.length - 1];
}

describe("socket() - reactive browser client", () => {
  beforeEach(() => {
    _setSSR(false);
    MockWebSocket.instances = [];
    (globalThis as unknown as Record<string, unknown>).WebSocket = MockWebSocket;
  });
  afterEach(() => _setSSR(true));

  it("moves status from connecting to open", () => {
    const live = socket("/chat");
    expect(live.status.value).toBe("connecting");
    latest().simulateOpen();
    expect(live.status.value).toBe("open");
    live.close();
  });

  it("parses each frame into last", () => {
    const live = socket("/chat");
    latest().simulateOpen();
    latest().simulateMessage('{"from":"a","text":"hi"}');
    expect(live.last.value).toEqual({ from: "a", text: "hi" });
    live.close();
  });

  it("queues sends until open, then flushes them as JSON", () => {
    const live = socket("/chat");
    live.send({ text: "early" });
    expect(latest().sent).toEqual([]);
    latest().simulateOpen();
    expect(latest().sent).toEqual(['{"text":"early"}']);
    live.close();
  });

  it("reconnects after a drop", async () => {
    const live = socket("/chat", { reconnect: { initialDelay: 1, jitter: false } });
    latest().simulateOpen();
    latest().simulateDrop();
    expect(live.status.value).toBe("connecting");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(MockWebSocket.instances).toHaveLength(2);
    live.close();
  });

  it("gives up as closed after maxAttempts", () => {
    const live = socket("/chat", { reconnect: { maxAttempts: 0 } });
    latest().simulateDrop();
    expect(live.status.value).toBe("closed");
  });

  it("stops reconnecting after close()", async () => {
    const live = socket("/chat", { reconnect: { initialDelay: 1, jitter: false } });
    live.close();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(live.status.value).toBe("closed");
  });

  it("SSR mode - opens no connection", () => {
    _setSSR(true);
    const live = socket("/chat");
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(live.status.value).toBe("connecting");
    _setSSR(false);
  });
});

describe("socketUrl() - route ids to URLs", () => {
  it("fills [param], :param and catch-all segments, then the query", () => {
    expect(socketUrl("/rooms/[id]", { id: "a b" })).toBe("/rooms/a%20b");
    expect(socketUrl("/u/:handle", { handle: "x" }, { token: "ok" })).toBe("/u/x?token=ok");
    expect(socketUrl("/files/[...rest]", { rest: ["a", "b"] })).toBe("/files/a/b");
  });

  it("throws naming a missing param", () => {
    expect(() => socketUrl("/rooms/[id]")).toThrow(/params\.id/);
  });
});
