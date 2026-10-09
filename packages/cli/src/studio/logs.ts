// The flat request-log view of Studio traces. Traces replaced the log buffer
// (PRD-63); this shape stays only for the Logs panel until task 2 removes it.

import type { Trace } from "../../../core/src/server/trace";

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  id: string;
  time: number; // epoch ms
  level: LogLevel;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  kind: string;
  error?: string;
}

/**
 * Map an HTTP status code to a log level. 5xx → error, 4xx → warn, else info.
 */
export function levelForStatus(status: number): LogLevel {
  if (status >= 500) return "error";
  if (status >= 400) return "warn";
  return "info";
}

export function logEntryFromTrace(trace: Trace): LogEntry {
  const entry: LogEntry = {
    id: trace.id,
    time: trace.startedAt,
    level: levelForStatus(trace.status),
    method: trace.method,
    path: trace.path,
    status: trace.status,
    durationMs: Math.round(trace.durationMs),
    kind: trace.kind,
  };
  if (typeof trace.attrs.error === "string") entry.error = trace.attrs.error;
  return entry;
}
