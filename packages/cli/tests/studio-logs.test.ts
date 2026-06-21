import { describe, expect, it } from "bun:test";

import { createStudioHandler } from "../src/studio";
import { createLogBuffer, levelForStatus } from "../src/studio/logs";

// ---------------------------------------------------------------------------
// Task 3: structured server log sink
// ---------------------------------------------------------------------------
describe("createLogBuffer() — ring buffer", () => {
  it("records entries, stamping an incrementing id and a timestamp", () => {
    const buf = createLogBuffer();
    const e = buf.record({
      level: "info",
      method: "GET",
      path: "/",
      status: 200,
      durationMs: 12,
      kind: "page",
    });
    expect(e.id).toBe(1);
    expect(typeof e.time).toBe("number");
    expect(buf.entries()).toHaveLength(1);
    expect(buf.entries()[0]).toMatchObject({ path: "/", status: 200, kind: "page" });
  });

  it("bounds its size to the capacity, evicting oldest entries", () => {
    const buf = createLogBuffer(3);
    for (let i = 0; i < 5; i++) {
      buf.record({
        level: "info",
        method: "GET",
        path: `/${i}`,
        status: 200,
        durationMs: 1,
        kind: "page",
      });
    }
    const entries = buf.entries();
    expect(entries).toHaveLength(3);
    // Oldest two (/0, /1) evicted; newest three remain in order.
    expect(entries.map((e) => e.path)).toEqual(["/2", "/3", "/4"]);
  });

  it("notifies subscribers of each new entry and stops after unsubscribe", () => {
    const buf = createLogBuffer();
    const seen: string[] = [];
    const unsubscribe = buf.subscribe((e) => seen.push(e.path));
    buf.record({
      level: "info",
      method: "GET",
      path: "/a",
      status: 200,
      durationMs: 1,
      kind: "page",
    });
    unsubscribe();
    buf.record({
      level: "info",
      method: "GET",
      path: "/b",
      status: 200,
      durationMs: 1,
      kind: "page",
    });
    expect(seen).toEqual(["/a"]);
  });

  it("isolates a throwing subscriber from the rest of logging", () => {
    const buf = createLogBuffer();
    const seen: string[] = [];
    buf.subscribe(() => {
      throw new Error("boom");
    });
    buf.subscribe((e) => seen.push(e.path));
    expect(() =>
      buf.record({
        level: "info",
        method: "GET",
        path: "/a",
        status: 200,
        durationMs: 1,
        kind: "page",
      }),
    ).not.toThrow();
    expect(seen).toEqual(["/a"]);
  });
});

describe("levelForStatus() — status → level", () => {
  it("maps status ranges to levels", () => {
    expect(levelForStatus(200)).toBe("info");
    expect(levelForStatus(302)).toBe("info");
    expect(levelForStatus(404)).toBe("warn");
    expect(levelForStatus(500)).toBe("error");
  });
});

describe("createStudioHandler() — log endpoints", () => {
  it("serves the current buffer from /api/logs", async () => {
    const buf = createLogBuffer();
    buf.record({
      level: "info",
      method: "GET",
      path: "/x",
      status: 200,
      durationMs: 5,
      kind: "page",
    });
    const handler = createStudioHandler({ enabled: true, logBuffer: buf });
    const res = (await handler(new Request("http://localhost:3000/__studio/api/logs"))) as Response;
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0].path).toBe("/x");
  });

  it("streams new entries from /events as text/event-stream", async () => {
    const buf = createLogBuffer();
    const handler = createStudioHandler({ enabled: true, logBuffer: buf });
    const res = (await handler(new Request("http://localhost:3000/__studio/events"))) as Response;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const reader = res.body!.getReader();
    buf.record({
      level: "info",
      method: "GET",
      path: "/live",
      status: 200,
      durationMs: 3,
      kind: "page",
    });
    const { value } = await reader.read();
    const chunk = new TextDecoder().decode(value);
    expect(chunk).toContain("data:");
    expect(chunk).toContain("/live");
    await reader.cancel();
  });
});
