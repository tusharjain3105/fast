// Structured request-log sink for Fast Studio. A bounded in-memory ring buffer that
// the dev server writes to (alongside its console output) and the Studio UI reads via
// GET /__studio/api/logs (snapshot) + GET /__studio/events (live SSE stream).

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  id: number;
  time: number; // epoch ms
  level: LogLevel;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  kind: string; // "page" | "api" | "error" | …
  error?: string;
}

export type LogInput = Omit<LogEntry, "id" | "time">;

export interface LogBuffer {
  record: (input: LogInput) => LogEntry;
  entries: () => LogEntry[];
  subscribe: (listener: (entry: LogEntry) => void) => () => void;
  clear: () => void;
}

const DEFAULT_CAPACITY = 500;

/**
 * Create a bounded log buffer. Holds at most `capacity` most-recent entries; older
 * entries are evicted. `record` returns the stored entry (with id + time stamped) and
 * notifies live subscribers.
 */
export function createLogBuffer(capacity: number = DEFAULT_CAPACITY): LogBuffer {
  const buffer: LogEntry[] = [];
  const listeners = new Set<(entry: LogEntry) => void>();
  let nextId = 1;

  function record(input: LogInput): LogEntry {
    const entry: LogEntry = { ...input, id: nextId++, time: Date.now() };
    buffer.push(entry);
    if (buffer.length > capacity) buffer.shift();
    for (const listener of listeners) {
      try {
        listener(entry);
      } catch {
        // A failing subscriber (e.g. a closed SSE stream) must not break logging.
      }
    }
    return entry;
  }

  function entries(): LogEntry[] {
    return buffer.slice();
  }

  function subscribe(listener: (entry: LogEntry) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function clear(): void {
    buffer.length = 0;
  }

  return { record, entries, subscribe, clear };
}

/**
 * Map an HTTP status code to a log level. 5xx → error, 4xx → warn, else info.
 */
export function levelForStatus(status: number): LogLevel {
  if (status >= 500) return "error";
  if (status >= 400) return "warn";
  return "info";
}
