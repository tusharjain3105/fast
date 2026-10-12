import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "k6", "load.js");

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

export async function runK6(spec: LoadSpec): Promise<LoadResult> {
  const dir = mkdtempSync(join(tmpdir(), "fast-bench-k6-"));
  const summaryPath = join(dir, "summary.json");
  try {
    const proc = Bun.spawn([k6Binary(), ...k6Args(spec, summaryPath)], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(`k6 exited ${code} for ${spec.url}:\n${(out + err).trim()}`);
    return parseK6Summary(JSON.parse(readFileSync(summaryPath, "utf8")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
