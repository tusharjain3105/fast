import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import type { ReconnectOptions } from "../../src/reactivity/live";
import { calcDelay, live } from "../../src/reactivity/live";

// ---------------------------------------------------------------------------
// MockEventSource — simulates browser EventSource for testing
// ---------------------------------------------------------------------------

class MockEventSource {
  static instances: MockEventSource[] = [];

  url: string;
  readyState = 0; // CONNECTING

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  private _listeners = new Map<string, Set<(e: MessageEvent) => void>>();
  closeCalled = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener): void {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type)?.add(listener as (e: MessageEvent) => void);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this._listeners.get(type)?.delete(listener as (e: MessageEvent) => void);
  }

  close(): void {
    this.readyState = 2;
    this.closeCalled = true;
  }

  // Test helpers
  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  simulateMessage(data: string): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  simulateError(): void {
    this.onerror?.(new Event("error"));
  }

  simulateNamedEvent(type: string, data: string): void {
    const listeners = this._listeners.get(type);
    if (listeners) {
      const event = new MessageEvent(type, { data });
      for (const listener of listeners) listener(event);
    }
  }
}

// Install mock before tests, restore after
function setupMockEventSource(): void {
  MockEventSource.instances = [];
  (globalThis as unknown as Record<string, unknown>).EventSource = MockEventSource;
}

function latestInstance(): MockEventSource {
  return MockEventSource.instances[MockEventSource.instances.length - 1];
}

// ---------------------------------------------------------------------------
// Task 1: live() client primitive — state transitions and data updates
// ---------------------------------------------------------------------------
describe("live(): state transitions", () => {
  beforeEach(() => {
    _setSSR(false);
    setupMockEventSource();
  });
  afterEach(() => _setSSR(true));

  it("initial state is 'connecting'", () => {
    const stream = live("/api/events");
    expect(stream.state.value).toBe("connecting");
    stream.close();
  });

  it("state becomes 'open' on EventSource onopen", () => {
    const stream = live("/api/events");
    latestInstance().simulateOpen();
    expect(stream.state.value).toBe("open");
    stream.close();
  });

  it("connected is true when state is 'open'", () => {
    const stream = live("/api/events");
    expect(stream.connected.value).toBe(false);
    latestInstance().simulateOpen();
    expect(stream.connected.value).toBe(true);
    stream.close();
  });

  it("data updates when onmessage fires with JSON", () => {
    const stream = live("/api/events");
    latestInstance().simulateMessage(JSON.stringify({ count: 42 }));
    expect(stream.data.value).toEqual({ count: 42 });
    stream.close();
  });

  it("data updates with raw string when JSON.parse fails", () => {
    const stream = live("/api/events");
    latestInstance().simulateMessage("plain text");
    expect(stream.data.value).toBe("plain text");
    stream.close();
  });

  it("state becomes 'closed' after close()", () => {
    const stream = live("/api/events");
    latestInstance().simulateOpen();
    stream.close();
    expect(stream.state.value).toBe("closed");
  });

  it("close() calls EventSource.close()", () => {
    const stream = live("/api/events");
    const es = latestInstance();
    stream.close();
    expect(es.closeCalled).toBe(true);
  });

  it("reconnect() creates a new EventSource", () => {
    const stream = live("/api/events");
    const countBefore = MockEventSource.instances.length;
    stream.close();
    stream.reconnect();
    expect(MockEventSource.instances.length).toBe(countBefore + 1);
    stream.close();
  });

  it("reconnect() resets state to 'connecting' then 'open'", () => {
    const stream = live("/api/events");
    stream.close();
    stream.reconnect();
    expect(stream.state.value).toBe("connecting");
    latestInstance().simulateOpen();
    expect(stream.state.value).toBe("open");
    stream.close();
  });
});

// ---------------------------------------------------------------------------
// Task 2: Named event channels — on() subscribes to specific event types
// ---------------------------------------------------------------------------
describe("live(): named event channels (on())", () => {
  beforeEach(() => {
    _setSSR(false);
    setupMockEventSource();
  });
  afterEach(() => _setSSR(true));

  it("on() handler receives named event data as parsed JSON", () => {
    const stream = live("/api/events");
    const received: unknown[] = [];
    stream.on("user-joined", (data) => received.push(data));

    latestInstance().simulateNamedEvent("user-joined", JSON.stringify({ id: 1 }));
    expect(received).toEqual([{ id: 1 }]);
    stream.close();
  });

  it("on() handler receives raw string when JSON.parse fails", () => {
    const stream = live("/api/events");
    const received: unknown[] = [];
    stream.on("ping", (data) => received.push(data));

    latestInstance().simulateNamedEvent("ping", "pong");
    expect(received).toEqual(["pong"]);
    stream.close();
  });

  it("on() handler only fires for its own event type", () => {
    const stream = live("/api/events");
    const received: unknown[] = [];
    stream.on("message", (data) => received.push(data));

    latestInstance().simulateNamedEvent("other-event", JSON.stringify({ x: 1 }));
    expect(received).toHaveLength(0);
    stream.close();
  });

  it("multiple on() subscriptions for different event types work independently", () => {
    const stream = live("/api/events");
    const joined: unknown[] = [];
    const left: unknown[] = [];
    stream.on("user-joined", (data) => joined.push(data));
    stream.on("user-left", (data) => left.push(data));

    const es = latestInstance();
    es.simulateNamedEvent("user-joined", '"alice"');
    es.simulateNamedEvent("user-left", '"bob"');

    expect(joined).toEqual(["alice"]);
    expect(left).toEqual(["bob"]);
    stream.close();
  });

  it("unsubscribe function removes the listener", () => {
    const stream = live("/api/events");
    const received: unknown[] = [];
    const unsub = stream.on("update", (data) => received.push(data));

    const es = latestInstance();
    es.simulateNamedEvent("update", '"first"');
    unsub();
    es.simulateNamedEvent("update", '"second"');

    expect(received).toEqual(["first"]);
    stream.close();
  });

  it("named listeners are re-attached after reconnect()", () => {
    const stream = live("/api/events");
    const received: unknown[] = [];
    stream.on("tick", (data) => received.push(data));

    stream.close();
    stream.reconnect();

    latestInstance().simulateNamedEvent("tick", '"tock"');
    expect(received).toEqual(["tock"]);
    stream.close();
  });
});

// ---------------------------------------------------------------------------
// Task 5: calcDelay() — unit tests for exponential backoff math
// ---------------------------------------------------------------------------
describe("calcDelay(): exponential backoff math", () => {
  const base: ReconnectOptions = {
    maxAttempts: 10,
    initialDelay: 1000,
    maxDelay: 30000,
    jitter: false,
  };

  it("attempt 0 returns initialDelay", () => {
    expect(calcDelay(0, base)).toBe(1000);
  });

  it("attempt 1 returns initialDelay * 2", () => {
    expect(calcDelay(1, base)).toBe(2000);
  });

  it("attempt 2 returns initialDelay * 4", () => {
    expect(calcDelay(2, base)).toBe(4000);
  });

  it("caps at maxDelay", () => {
    expect(calcDelay(10, { ...base, maxDelay: 5000 })).toBe(5000);
  });

  it("jitter keeps result within ±20% of base", () => {
    const opts: ReconnectOptions = { ...base, jitter: true, initialDelay: 1000 };
    for (let i = 0; i < 50; i++) {
      const delay = calcDelay(0, opts);
      expect(delay).toBeGreaterThanOrEqual(800);
      expect(delay).toBeLessThanOrEqual(1200);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 5: live() reconnection state machine — real short timers
// ---------------------------------------------------------------------------
describe("live(): exponential backoff reconnection", () => {
  beforeEach(() => {
    _setSSR(false);
    setupMockEventSource();
  });
  afterEach(() => _setSSR(true));

  it("onerror immediately transitions state to 'connecting'", () => {
    const stream = live("/api/events", {
      reconnect: { maxAttempts: 3, initialDelay: 500, maxDelay: 30000, jitter: false },
    });
    latestInstance().simulateOpen();
    latestInstance().simulateError();
    expect(stream.state.value).toBe("connecting");
    stream.close();
  });

  it("state is 'closed' permanently when attempt >= maxAttempts on error", () => {
    // maxAttempts: 0 means: first error closes permanently (attempt 0 >= 0)
    const stream = live("/api/events", {
      reconnect: { maxAttempts: 0, initialDelay: 100, maxDelay: 10000, jitter: false },
    });
    latestInstance().simulateError();
    expect(stream.state.value).toBe("closed");
  });

  it("creates new EventSource after backoff delay elapses", async () => {
    const countBefore = MockEventSource.instances.length;
    const stream = live("/api/events", {
      reconnect: { maxAttempts: 5, initialDelay: 10, maxDelay: 10000, jitter: false },
    });

    latestInstance().simulateError(); // triggers 10ms timer
    // At this point no new ES yet
    expect(MockEventSource.instances.length).toBe(countBefore + 1);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(MockEventSource.instances.length).toBe(countBefore + 2);

    stream.close();
  });

  it("state becomes 'open' after reconnect EventSource fires onopen", async () => {
    const stream = live("/api/events", {
      reconnect: { maxAttempts: 5, initialDelay: 10, maxDelay: 10000, jitter: false },
    });

    latestInstance().simulateError();
    await new Promise((resolve) => setTimeout(resolve, 20));

    latestInstance().simulateOpen();
    expect(stream.state.value).toBe("open");
    stream.close();
  });

  it("onerror: closes the failed EventSource, so only one connection is ever live", async () => {
    const stream = live("/api/events", {
      reconnect: { maxAttempts: 5, initialDelay: 5, maxDelay: 10000, jitter: false },
    });
    for (let i = 0; i < 3; i++) {
      latestInstance().simulateError();
      // Past the backoff of 5, 10 and 20 ms.
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    // The browser reconnects an errored EventSource on its own; one left open per error piles
    // up past the browser's six connections per origin and stalls every other request.
    const unclosed = MockEventSource.instances.filter((es) => es.readyState !== 2);
    expect(MockEventSource.instances.length).toBe(4);
    expect(unclosed).toEqual([latestInstance()]);
    stream.close();
  });

  it("maxAttempts reached: the failed EventSource is closed", () => {
    const stream = live("/api/events", {
      reconnect: { maxAttempts: 0, initialDelay: 100, maxDelay: 10000, jitter: false },
    });
    latestInstance().simulateError();
    expect(stream.state.value).toBe("closed");
    expect(latestInstance().closeCalled).toBe(true);
  });

  it("attempt counter resets to 0 after successful connection", async () => {
    const stream = live("/api/events", {
      reconnect: { maxAttempts: 5, initialDelay: 10, maxDelay: 10000, jitter: false },
    });

    // Error -> reconnect -> open -> error again should still reconnect (not close)
    latestInstance().simulateError();
    await new Promise((resolve) => setTimeout(resolve, 20));
    latestInstance().simulateOpen(); // resets attempt to 0

    latestInstance().simulateError();
    expect(stream.state.value).toBe("connecting"); // still reconnecting, not closed

    stream.close();
  });
});
