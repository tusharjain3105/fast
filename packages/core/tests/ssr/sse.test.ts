import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { sse } from "../../src/sse";

// ---------------------------------------------------------------------------
// Helpers — read SSE stream output
// ---------------------------------------------------------------------------

async function collectStream(response: Response, maxChunks = 10): Promise<string> {
  const reader = response.body!.getReader();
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
    expect(receivedId).toBe("evt-100");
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

describe("sse() — heartbeat (Task 4)", () => {
  beforeEach(() => {
    mock.timers.enable(["setInterval", "clearInterval"]);
  });
  afterEach(() => {
    mock.timers.restore();
  });

  it("sends : heartbeat comment after 25 seconds", async () => {
    const handler = sse(async (_emit) => () => {});
    const response = await handler({ request: makeRequest() });

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let output = "";

    // Advance timer by 25 seconds to trigger heartbeat
    mock.timers.tick(25000);

    // Read what was written
    const { value } = await reader.read();
    if (value) output += decoder.decode(value);

    reader.cancel();
    expect(output).toContain(": heartbeat");
  });
});
