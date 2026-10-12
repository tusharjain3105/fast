import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { k6Args, parseK6Summary, runK6 } from "../src/k6";

// ---------------------------------------------------------------------------
// Task 3: k6 drives each route and reports rps, p50, p99 and error rate
// ---------------------------------------------------------------------------

describe("k6 — summary parsing", () => {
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

  it("no successful response at all — latency falls back to every request, error rate says why", () => {
    const summary = fixture();
    delete summary.metrics["http_req_duration{expected_response:true}"];
    summary.metrics.http_req_failed = { passes: 10, fails: 0, value: 1 };
    expect(parseK6Summary(summary)).toMatchObject({ rps: 0, p50: 0.09, p99: 0.5, errorRate: 1 });
  });

  it("a summary without a metric — throws naming it", () => {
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

describe("k6 — a real run", () => {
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

  it("a route answering 500 — error rate 1", async () => {
    const result = await runK6({
      url: `http://127.0.0.1:${server?.port}/bad`,
      method: "GET",
      connections: 2,
      duration: "1s",
    });
    expect(result.errorRate).toBe(1);
  }, 30_000);
});
