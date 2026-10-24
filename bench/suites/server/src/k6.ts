import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "k6", "load.js");
const SOCKET_SCRIPT = join(import.meta.dir, "..", "k6", "ws.js");

export interface LoadSpec {
  url: string;
  method: "GET" | "POST";
  body?: string;
  /** k6 virtual users, each one keep-alive connection. */
  connections: number;
  duration: string;
  /** A Cookie header for every request: the batteries apps' session. */
  cookie?: string;
}

export interface LoadResult {
  rps: number;
  /** Milliseconds. */
  p50: number;
  p99: number;
  /** Failed requests (network errors and non-2xx/3xx) over all requests. */
  errorRate: number;
}

export interface SocketLoadSpec {
  /** ws:// URL of the route. */
  url: string;
  /** echo: every VU waits for its own reply. broadcast: VU 1 sends to a room of every VU. */
  scenario: "echo" | "broadcast";
  /** k6 virtual users, each one WebSocket connection. */
  connections: number;
  /** Seconds of the measured window; the rate is messages over this window. */
  seconds: number;
  /** Broadcast only: milliseconds for every client to join before VU 1 starts sending. */
  settleMs?: number;
}

function k6Binary(): string {
  return Bun.which("k6") ?? "/opt/homebrew/bin/k6";
}

export function k6Args(spec: LoadSpec, summaryPath: string): string[] {
  const env = {
    URL: spec.url,
    METHOD: spec.method,
    VUS: String(spec.connections),
    DURATION: spec.duration,
    ...(spec.body === undefined ? {} : { BODY: spec.body }),
    ...(spec.cookie === undefined ? {} : { COOKIE: spec.cookie }),
  };
  return [
    "run",
    "--quiet",
    "--no-color",
    // One warning line per failed request otherwise: hundreds of thousands at 1000 connections.
    "--log-output=none",
    "--summary-export",
    summaryPath,
    ...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
    SCRIPT,
  ];
}

export function k6SocketArgs(spec: SocketLoadSpec, summaryPath: string): string[] {
  const env = {
    URL: spec.url,
    SCENARIO: spec.scenario,
    VUS: String(spec.connections),
    DURATION_MS: String(Math.round(spec.seconds * 1000)),
    SETTLE_MS: String(spec.settleMs ?? 0),
  };
  return [
    "run",
    "--quiet",
    "--no-color",
    "--log-output=none",
    "--summary-export",
    summaryPath,
    ...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
    SOCKET_SCRIPT,
  ];
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new Error(`k6 summary: missing ${path}`);
  }
  return value as Record<string, unknown>;
}

function number(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`k6 summary: missing ${path}`);
  }
  return value;
}

const SUCCESSFUL_DURATION = "http_req_duration{expected_response:true}";

/**
 * Throughput and latency of successful requests only. k6 counts a refused
 * connection as a request that took microseconds, so with errors in, a server
 * that drops connections would look faster.
 */
export function parseK6Summary(summary: unknown): LoadResult {
  const metrics = record(record(summary, "summary").metrics, "metrics");
  const requests = record(metrics.http_reqs, "http_reqs");
  const all = record(metrics.http_req_duration, "http_req_duration");
  const failed = record(metrics.http_req_failed, "http_req_failed");
  const errorRate = number(failed.value, "http_req_failed.value");
  // Absent only when nothing succeeded; errorRate 1 then says the latency is of failures.
  const duration =
    metrics[SUCCESSFUL_DURATION] === undefined
      ? all
      : record(metrics[SUCCESSFUL_DURATION], SUCCESSFUL_DURATION);
  return {
    rps: number(requests.rate, "http_reqs.rate") * (1 - errorRate),
    p50: number(duration.med, "http_req_duration.med"),
    p99: number(duration["p(99)"], "http_req_duration.p(99)"),
    errorRate,
  };
}

/**
 * The socket script's own metrics: messages are successful round trips or deliveries,
 * counted over the measured window rather than k6's whole run, which includes connecting
 * and, for broadcast, the time the room takes to fill.
 */
export function parseK6SocketSummary(summary: unknown, seconds: number): LoadResult {
  const metrics = record(record(summary, "summary").metrics, "metrics");
  const errors = record(metrics.ws_errors, "ws_errors");
  const errorRate = number(errors.value, "ws_errors.value");
  // Nothing came back within the window, so the latency is at least the window: 0 would
  // read as the best result. (The HTTP parser has failed requests' latency to fall back on.)
  if (metrics.ws_messages === undefined) {
    const window = seconds * 1000;
    return { rps: 0, p50: window, p99: window, errorRate };
  }
  const count = number(record(metrics.ws_messages, "ws_messages").count, "ws_messages.count");
  const latency = record(metrics.ws_latency, "ws_latency");
  return {
    rps: count / seconds,
    p50: number(latency.med, "ws_latency.med"),
    p99: number(latency["p(99)"], "ws_latency.p(99)"),
    errorRate,
  };
}

async function runK6Summary(
  args: (summaryPath: string) => string[],
  what: string,
): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "fast-bench-k6-"));
  const summaryPath = join(dir, "summary.json");
  try {
    const proc = Bun.spawn([k6Binary(), ...args(summaryPath)], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(`k6 exited ${code} for ${what}:\n${(out + err).trim()}`);
    return JSON.parse(readFileSync(summaryPath, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function runK6(spec: LoadSpec): Promise<LoadResult> {
  return parseK6Summary(await runK6Summary((path) => k6Args(spec, path), spec.url));
}

export async function runK6Socket(spec: SocketLoadSpec): Promise<LoadResult> {
  const summary = await runK6Summary((path) => k6SocketArgs(spec, path), spec.url);
  return parseK6SocketSummary(summary, spec.seconds);
}
