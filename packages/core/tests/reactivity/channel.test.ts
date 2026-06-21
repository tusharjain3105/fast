import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { channel } from "../../src/reactivity/channel";
import { _setSSR } from "../../src/reactivity/env";

// ---------------------------------------------------------------------------
// MockWebSocket — simulates browser WebSocket for testing
// ---------------------------------------------------------------------------

class MockWebSocket {
  static instances: MockWebSocket[] = [];

  url: string;
  readyState = 0; // CONNECTING
  sent: string[] = [];
  closeCalled = false;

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
    this.readyState = 3; // CLOSED
    this.closeCalled = true;
    this.onclose?.(new CloseEvent("close"));
  }

  // Test helpers
  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.(new Event("open"));
  }

  simulateMessage(data: string): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  simulateError(): void {
    this.onerror?.(new Event("error"));
  }

  simulateClose(code = 1000): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close", { code }));
  }
}

function setupMockWebSocket(): void {
  MockWebSocket.instances = [];
  (globalThis as unknown as Record<string, unknown>).WebSocket = MockWebSocket;
}

function latestInstance(): MockWebSocket {
  return MockWebSocket.instances[MockWebSocket.instances.length - 1];
}

// ---------------------------------------------------------------------------
// channel() tests
// ---------------------------------------------------------------------------
describe("channel() — basic functionality", () => {
  beforeEach(() => {
    _setSSR(false);
    setupMockWebSocket();
  });
  afterEach(() => _setSSR(true));

  it("initial state is 'connecting'", () => {
    const ws = channel("/ws/test");
    expect(ws.state.value).toBe("connecting");
    ws.close();
  });

  it("state becomes 'open' on WebSocket onopen", () => {
    const ws = channel("/ws/test");
    latestInstance().simulateOpen();
    expect(ws.state.value).toBe("open");
    ws.close();
  });

  it("send() serializes to JSON envelope", () => {
    const ws = channel("/ws/test");
    latestInstance().simulateOpen();
    ws.send("chat:message", { text: "hello" });

    expect(latestInstance().sent).toHaveLength(1);
    expect(JSON.parse(latestInstance().sent[0])).toEqual({
      event: "chat:message",
      data: { text: "hello" },
    });
    ws.close();
  });

  it("on() handler receives parsed data for matching event", () => {
    const ws = channel("/ws/test");
    const received: unknown[] = [];
    ws.on("chat:message", (data) => received.push(data));

    latestInstance().simulateMessage(
      JSON.stringify({
        event: "chat:message",
        data: { text: "hello", userId: "123" },
      }),
    );

    expect(received).toEqual([{ text: "hello", userId: "123" }]);
    ws.close();
  });

  it("on() handler ignores other events", () => {
    const ws = channel("/ws/test");
    const received: unknown[] = [];
    ws.on("chat:message", (data) => received.push(data));

    latestInstance().simulateMessage(
      JSON.stringify({
        event: "other",
        data: { foo: "bar" },
      }),
    );

    expect(received).toHaveLength(0);
    ws.close();
  });
});

describe("channel() — message queuing", () => {
  beforeEach(() => {
    _setSSR(false);
    setupMockWebSocket();
  });
  afterEach(() => _setSSR(true));

  it("queues messages when not connected", () => {
    const ws = channel("/ws/test");
    ws.send("msg", { i: 1 });
    expect(latestInstance().sent).toHaveLength(0);

    latestInstance().simulateOpen();
    expect(latestInstance().sent).toHaveLength(1);
    expect(JSON.parse(latestInstance().sent[0])).toEqual({ event: "msg", data: { i: 1 } });
    ws.close();
  });

  it("enforces maxSize and strategy (drop-oldest)", () => {
    const ws = channel("/ws/test", { queue: { maxSize: 2, strategy: "drop-oldest" } });
    ws.send("msg", { i: 1 });
    ws.send("msg", { i: 2 });
    ws.send("msg", { i: 3 }); // Should drop {i: 1}

    latestInstance().simulateOpen();
    expect(latestInstance().sent).toHaveLength(2);
    expect(JSON.parse(latestInstance().sent[0]).data.i).toBe(2);
    expect(JSON.parse(latestInstance().sent[1]).data.i).toBe(3);
    ws.close();
  });
});

describe("channel() — reconnection", () => {
  beforeEach(() => {
    _setSSR(false);
    setupMockWebSocket();
  });
  afterEach(() => _setSSR(true));

  it("reconnects on close with exponential backoff", async () => {
    const ws = channel("/ws/test", {
      reconnect: { maxAttempts: 5, initialDelay: 10, maxDelay: 100, jitter: false },
    });
    const firstInstance = latestInstance();
    firstInstance.simulateClose();

    expect(ws.state.value).toBe("connecting");

    // Wait for backoff
    await new Promise((r) => setTimeout(r, 20));

    expect(MockWebSocket.instances.length).toBe(2);
    latestInstance().simulateOpen();
    expect(ws.state.value).toBe("open");
    ws.close();
  });
});
