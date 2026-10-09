import { afterEach, describe, expect, it } from "bun:test";

import {
  annotateTrace,
  createTraceBuffer,
  disableTracing,
  enableTracing,
  runTraced,
  type Trace,
} from "../../core/src/server/trace";
import { createStudioHandler } from "../src/studio";
import { levelForStatus, logEntryFromTrace } from "../src/studio/logs";

function trace(overrides: Partial<Trace> = {}): Trace {
  return {
    id: "t1",
    startedAt: 1_700_000_000_000,
    method: "GET",
    path: "/x",
    kind: "page",
    status: 200,
    durationMs: 4.6,
    attrs: {},
    spans: [],
    ...overrides,
  };
}

describe("levelForStatus() — status → level", () => {
  it("maps status ranges to levels", () => {
    expect(levelForStatus(200)).toBe("info");
    expect(levelForStatus(302)).toBe("info");
    expect(levelForStatus(404)).toBe("warn");
    expect(levelForStatus(500)).toBe("error");
  });
});

// ---------------------------------------------------------------------------
// PRD-63 Task 1: the Logs panel reads traces until task 2 replaces it
// ---------------------------------------------------------------------------
describe("logEntryFromTrace() — flat view of a trace", () => {
  it("keeps the request line, status, rounded duration and kind", () => {
    expect(logEntryFromTrace(trace())).toEqual({
      id: "t1",
      time: 1_700_000_000_000,
      level: "info",
      method: "GET",
      path: "/x",
      status: 200,
      durationMs: 5,
      kind: "page",
    });
  });

  it("carries the error of a failed request", () => {
    const entry = logEntryFromTrace(trace({ status: 500, attrs: { error: "boom" } }));
    expect(entry).toMatchObject({ level: "error", error: "boom" });
  });
});

describe("createStudioHandler() — trace endpoints", () => {
  afterEach(() => disableTracing());

  it("serves traces from /api/traces and one by id", async () => {
    const buffer = createTraceBuffer();
    buffer.record(trace({ id: "a" }));
    buffer.record(trace({ id: "b", path: "/y" }));
    const handler = createStudioHandler({ enabled: true, traceBuffer: buffer });

    const list = (await handler(new Request("http://localhost/__studio/api/traces"))) as Response;
    expect(((await list.json()) as Trace[]).map((t) => t.id)).toEqual(["a", "b"]);

    const one = (await handler(new Request("http://localhost/__studio/api/traces/b"))) as Response;
    expect(((await one.json()) as Trace).path).toBe("/y");

    const missing = (await handler(
      new Request("http://localhost/__studio/api/traces/nope"),
    )) as Response;
    expect(missing.status).toBe(404);
  });

  it("serves the log view from /api/logs", async () => {
    const buffer = createTraceBuffer();
    buffer.record(trace());
    const handler = createStudioHandler({ enabled: true, traceBuffer: buffer });
    const res = (await handler(new Request("http://localhost/__studio/api/logs"))) as Response;
    expect(await res.json()).toEqual([logEntryFromTrace(trace())]);
  });

  it("streams new traces and their log view as server-sent events", async () => {
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    const handler = createStudioHandler({ enabled: true, traceBuffer: buffer });

    for (const [path, expected] of [
      ["/__studio/trace-events", '"spans"'],
      ["/__studio/events", '"level"'],
    ] as const) {
      const res = (await handler(new Request(`http://localhost${path}`))) as Response;
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      await runTraced({ method: "GET", path: "/live" }, async () => {
        annotateTrace({ kind: "page" });
        return new Response("ok");
      });
      const chunk = new TextDecoder().decode((await reader.read()).value);
      expect(chunk).toContain("data:");
      expect(chunk).toContain("/live");
      expect(chunk).toContain(expected);
      await reader.cancel();
    }
  });
});
