import { describe, expect, it } from "bun:test";

import { sse } from "../../src/sse";

// ---------------------------------------------------------------------------
// Helpers — read SSE stream output
// ---------------------------------------------------------------------------

async function collectStream(response: Response, maxChunks = 10): Promise<string> {
  // reader may be undefined if body is null — guard with early return
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let result = "";
  let chunks = 0;

  while (chunks < maxChunks) {
    const { done, value } = await reader.read();
    if (done) break;
    result += decoder.decode(value);
    chunks++;
    // Stop early once we have data to avoid hanging on open streams
    if (result.includes("\n\n")) break;
  }

  reader.cancel();
  return result;
}

function makeRequest(opts: { lastEventId?: string } = {}): Request {
  const headers: Record<string, string> = {};
  if (opts.lastEventId) headers["Last-Event-ID"] = opts.lastEventId;
  return new Request("http://localhost/api/events", { headers });
}

// ---------------------------------------------------------------------------
// Task 3: Server-side sse() handler
// ---------------------------------------------------------------------------
describe("sse() — response headers", () => {
  it("sets Content-Type: text/event-stream", async () => {
    const handler = sse(async (_emit) => () => {});
    const response = await handler({ request: makeRequest() });
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    response.body?.cancel();
  });

  it("sets Cache-Control: no-cache", async () => {
    const handler = sse(async (_emit) => () => {});
    const response = await handler({ request: makeRequest() });
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    response.body?.cancel();
  });

  it("returns a Response with a readable body", async () => {
    const handler = sse(async (_emit) => () => {});
    const response = await handler({ request: makeRequest() });
    expect(response).toBeInstanceOf(Response);
    expect(response.body).not.toBeNull();
    response.body?.cancel();
  });
});

describe("sse() — emit() output format", () => {
  it("writes event:\\ndata:\\n\\n format for named events", async () => {
    const handler = sse(async (emit) => {
      emit("user-joined", { id: 1 });
      return () => {};
    });

    const response = await handler({ request: makeRequest() });
    const output = await collectStream(response);

    expect(output).toContain("event: user-joined\n");
    expect(output).toContain(`data: ${JSON.stringify({ id: 1 })}\n`);
    expect(output).toContain("\n\n");
  });

  it("includes id: field when options.id is provided", async () => {
    const handler = sse(async (emit) => {
      emit("tick", "hello", { id: "evt-42" });
      return () => {};
    });

    const response = await handler({ request: makeRequest() });
    const output = await collectStream(response);

    expect(output).toContain("id: evt-42\n");
  });

  it("does not include id: field when options.id is not provided", async () => {
    const handler = sse(async (emit) => {
      emit("ping", "pong");
      return () => {};
    });

    const response = await handler({ request: makeRequest() });
    const output = await collectStream(response);

    expect(output).not.toContain("id:");
  });

  it("serializes non-string data as JSON", async () => {
    const handler = sse(async (emit) => {
      emit("update", { x: 42, active: true });
      return () => {};
    });

    const response = await handler({ request: makeRequest() });
    const output = await collectStream(response);

    expect(output).toContain(`data: {"x":42,"active":true}\n`);
  });
});

describe("sse() — Last-Event-ID replay (Task 4)", () => {
  it("passes null lastEventId when header is absent", async () => {
    let receivedId: string | null = "not-set";

    const handler = sse(async (_emit, ctx) => {
      receivedId = ctx.lastEventId;
      return () => {};
    });

    await handler({ request: makeRequest() });
    expect(receivedId).toBeNull();
  });

  it("passes the Last-Event-ID header value to the handler", async () => {
    let receivedId: string | null = null;

    const handler = sse(async (_emit, ctx) => {
      receivedId = ctx.lastEventId;
      return () => {};
    });

    await handler({ request: makeRequest({ lastEventId: "evt-100" }) });
    // receivedId is string | null — assert non-null before comparison
    expect(receivedId).not.toBeNull();
    expect(receivedId as unknown as string).toBe("evt-100");
  });
});

describe("sse() — cleanup on disconnect (Task 3)", () => {
  it("calls cleanup function when request is aborted", async () => {
    let cleanupCalled = false;

    const controller = new AbortController();
    const request = new Request("http://localhost/api/events", {
      signal: controller.signal,
    });

    const handler = sse(async (_emit) => {
      return () => {
        cleanupCalled = true;
      };
    });

    const response = await handler({ request });

    // Start reading to ensure stream start() has run
    // reader may be undefined if body is null — use non-null assertion since SSE always has a body
    const reader = response.body!.getReader();
    // Give the microtask queue time to process the stream start
    await new Promise((resolve) => setTimeout(resolve, 0));

    controller.abort();
    // Allow abort event to propagate
    await new Promise((resolve) => setTimeout(resolve, 0));

    reader.cancel();
    expect(cleanupCalled).toBe(true);
  });
});

// Heartbeat is tested via a configurable interval factory in sse.ts.
// The 25-second production interval is too long for unit tests; we verify
// the heartbeat mechanism using a short interval via the injectable option.
describe("sse() — heartbeat (Task 4)", () => {
  it("sends : heartbeat comment after the configured interval elapses", async () => {
    const handler = sse(async (_emit) => () => {}, { heartbeatMs: 20 });
    const response = await handler({ request: makeRequest() });

    // SSE always produces a body — use non-null assertion
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    // Wait longer than the heartbeat interval
    await new Promise((resolve) => setTimeout(resolve, 40));

    const { value } = await reader.read();
    const output = value ? decoder.decode(value) : "";

    reader.cancel();
    expect(output).toContain(": heartbeat");
  });

  it("heartbeat is reset after emit() sends a real event", async () => {
    // Use a wrapper object so TypeScript control-flow analysis does not
    // narrow emitRef to `never` inside the async callback closure.
    const ref: { emit: ((e: string, d: unknown) => void) | null } = { emit: null };

    const handler = sse(
      async (emit) => {
        ref.emit = emit;
        return () => {};
      },
      { heartbeatMs: 30 },
    );

    const response = await handler({ request: makeRequest() });
    // SSE always produces a body — use non-null assertion
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    // Wait for stream start to have run
    await new Promise((resolve) => setTimeout(resolve, 5));

    // Emit a real event just before heartbeat would fire — this resets the timer
    if (ref.emit !== null) ref.emit("ping", "pong");

    // Collect the real event
    const { value: v1 } = await reader.read();
    const chunk1 = v1 ? decoder.decode(v1) : "";

    // No heartbeat yet (timer was reset)
    expect(chunk1).not.toContain(": heartbeat");
    expect(chunk1).toContain("event: ping");

    reader.cancel();
  });
});
