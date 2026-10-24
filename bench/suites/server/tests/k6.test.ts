import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  k6Args,
  k6SocketArgs,
  parseK6SocketSummary,
  parseK6Summary,
  runK6,
  runK6Socket,
} from "../src/k6";

// ---------------------------------------------------------------------------
// Task 3: k6 drives each route and reports rps, p50, p99 and error rate
// ---------------------------------------------------------------------------

describe("k6: summary parsing", () => {
  function fixture(): { metrics: Record<string, Record<string, number>> } {
    return JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "k6-summary.json"), "utf8"));
  }

  it("counts only successful requests per second, and their latency, beside the error rate", () => {
    // A refused connection fails in microseconds and k6 counts it as a request: left in,
    // errors would raise the throughput and lower the latency.
    expect(parseK6Summary(fixture())).toEqual({
      rps: 79569.04102028818 * (1 - 12 / 79584),
      p50: 0.093,
      p99: 0.314,
      errorRate: 12 / 79584,
    });
  });

  it("no successful response at all: latency falls back to every request, error rate says why", () => {
    const summary = fixture();
    delete summary.metrics["http_req_duration{expected_response:true}"];
    summary.metrics.http_req_failed = { passes: 10, fails: 0, value: 1 };
    expect(parseK6Summary(summary)).toMatchObject({ rps: 0, p50: 0.09, p99: 0.5, errorRate: 1 });
  });

  it("a summary without a metric: throws naming it", () => {
    expect(() => parseK6Summary({ metrics: { http_reqs: { rate: 1 } } })).toThrow(
      "http_req_duration",
    );
  });

  it("passes the connection count, duration, method and body to the script", () => {
    const args = k6Args(
      {
        url: "http://127.0.0.1:1/echo",
        method: "POST",
        body: "{}",
        connections: 200,
        duration: "5s",
      },
      "/tmp/summary.json",
    );
    for (const pair of [
      "VUS=200",
      "DURATION=5s",
      "METHOD=POST",
      "BODY={}",
      "URL=http://127.0.0.1:1/echo",
    ]) {
      expect(args).toContain(pair);
    }
    expect(args).toContain("--summary-export");
  });

  it("passes a cookie only when one is given", () => {
    const spec = {
      url: "http://127.0.0.1:1/me",
      method: "GET" as const,
      connections: 1,
      duration: "1s",
    };
    expect(k6Args({ ...spec, cookie: "sid=7.x" }, "/tmp/s.json")).toContain("COOKIE=sid=7.x");
    expect(k6Args(spec, "/tmp/s.json").some((arg) => arg.startsWith("COOKIE="))).toBe(false);
  });
});

describe("k6: a real run", () => {
  let server: ReturnType<typeof Bun.serve> | null = null;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: (request) =>
        request.url.endsWith("/bad") ? new Response("no", { status: 500 }) : new Response("ok"),
    });
  });

  afterAll(() => {
    void server?.stop(true);
  });

  it("measures a healthy route with no errors", async () => {
    const result = await runK6({
      url: `http://127.0.0.1:${server?.port}/ok`,
      method: "GET",
      connections: 5,
      duration: "1s",
    });
    expect(result.rps).toBeGreaterThan(0);
    expect(result.p99).toBeGreaterThanOrEqual(result.p50);
    expect(result.errorRate).toBe(0);
  }, 30_000);

  it("a route answering 500: error rate 1", async () => {
    const result = await runK6({
      url: `http://127.0.0.1:${server?.port}/bad`,
      method: "GET",
      connections: 2,
      duration: "1s",
    });
    expect(result.errorRate).toBe(1);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// WebSockets: k6 drives ws-echo and ws-broadcast through the socket script
// ---------------------------------------------------------------------------

describe("k6: WebSocket summary parsing", () => {
  const summary = {
    metrics: {
      ws_messages: { count: 5000, rate: 4100 },
      ws_latency: { med: 0.21, "p(99)": 0.9 },
      ws_errors: { passes: 2, fails: 5000, value: 2 / 5002 },
    },
  };

  it("messages per second over the measured window, latency and the error rate", () => {
    expect(parseK6SocketSummary(summary, 5)).toEqual({
      rps: 1000,
      p50: 0.21,
      p99: 0.9,
      errorRate: 2 / 5002,
    });
  });

  it("no message came back: rate 0 and the error rate says why", () => {
    expect(
      parseK6SocketSummary({ metrics: { ws_errors: { passes: 3, fails: 0, value: 1 } } }, 5),
    ).toEqual({ rps: 0, p50: 0, p99: 0, errorRate: 1 });
  });

  it("nothing was recorded at all: throws", () => {
    expect(() => parseK6SocketSummary({ metrics: {} }, 5)).toThrow("ws_errors");
  });

  it("passes the scenario, connections and window to the socket script", () => {
    const args = k6SocketArgs(
      { url: "ws://127.0.0.1:1/ws-echo", scenario: "echo", connections: 50, seconds: 5 },
      "/tmp/summary.json",
    );
    for (const pair of [
      "SCENARIO=echo",
      "VUS=50",
      "DURATION_MS=5000",
      "URL=ws://127.0.0.1:1/ws-echo",
    ]) {
      expect(args).toContain(pair);
    }
    expect(args.at(-1)).toMatch(/k6\/ws\.js$/);
  });
});

describe("k6: a real WebSocket run", () => {
  let server: ReturnType<typeof Bun.serve> | null = null;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: (request, bunServer) =>
        bunServer.upgrade(request, { data: { path: new URL(request.url).pathname } })
          ? undefined
          : new Response("no", { status: 400 }),
      websocket: {
        data: {} as { path: string },
        open(ws): void {
          ws.subscribe("room");
        },
        message(ws, message): void {
          if (ws.data.path === "/ws-echo") ws.send(message);
          else if (ws.data.path === "/ws-wrong") ws.send("nope");
          else server?.publish("room", message);
        },
      },
    });
  });

  afterAll(() => {
    void server?.stop(true);
  });

  it("ws-echo: round trips with no errors", async () => {
    const result = await runK6Socket({
      url: `ws://127.0.0.1:${server?.port}/ws-echo`,
      scenario: "echo",
      connections: 5,
      seconds: 1,
    });
    expect(result.rps).toBeGreaterThan(0);
    expect(result.p99).toBeGreaterThanOrEqual(result.p50);
    expect(result.p50).toBeGreaterThan(0);
    expect(result.errorRate).toBe(0);
  }, 30_000);

  it("ws-echo: a reply that differs from the message is an error", async () => {
    const result = await runK6Socket({
      url: `ws://127.0.0.1:${server?.port}/ws-wrong`,
      scenario: "echo",
      connections: 2,
      seconds: 1,
    });
    expect(result.errorRate).toBe(1);
    expect(result.rps).toBe(0);
  }, 30_000);

  it("ws-broadcast: deliveries reach every client, sender included", async () => {
    const result = await runK6Socket({
      url: `ws://127.0.0.1:${server?.port}/ws-broadcast`,
      scenario: "broadcast",
      connections: 5,
      seconds: 1,
      settleMs: 200,
    });
    expect(result.rps).toBeGreaterThan(0);
    expect(result.p99).toBeGreaterThanOrEqual(result.p50);
    expect(result.errorRate).toBe(0);
  }, 30_000);

  it("a server that is not there: every connection fails", async () => {
    const result = await runK6Socket({
      url: "ws://127.0.0.1:1/ws-echo",
      scenario: "echo",
      connections: 2,
      seconds: 1,
    });
    expect(result).toEqual({ rps: 0, p50: 0, p99: 0, errorRate: 1 });
  }, 30_000);
});
