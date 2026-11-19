// Request traces for Fast Studio (PRD-81).
//
// A dev server turns tracing on with enableTracing(); nothing else does, so a
// built server never records a span. While it is on, runTraced() gives each
// request its own trace through AsyncLocalStorage, and span() nests timed work
// under whatever span it ran inside. No arguments are threaded through user
// code, and two requests in flight never see each other's spans.
//
// What a trace may hold is deliberately narrow: names, timings, SQL text and
// counts. Never cookie values, header values, SQL parameters or bodies. Studio
// shows traces in a browser and the agent bridge will hand them to a model, so
// anything recorded here should be safe to put on a screen.

import { AsyncLocalStorage } from "node:async_hooks";

export const TRACE_HEADER = "X-Fast-Trace";

// Process-global, so a database layer outside core can report queries without importing it.
const SQL_HOOK = Symbol.for("fast.trace.sql");

export type SpanKind =
  | "request"
  | "middleware"
  | "guard"
  | "handler"
  | "rpc"
  | "load"
  | "compile"
  | "render"
  | "sql"
  | "error";

export type TraceAttrs = Record<string, string | number | boolean>;

export interface TraceSpan {
  id: number;
  parentId: number | null;
  name: string;
  kind: SpanKind;
  /** Milliseconds since the trace started. */
  startMs: number;
  durationMs: number;
  attrs: TraceAttrs;
}

export interface Trace {
  id: string;
  /** Epoch milliseconds. */
  startedAt: number;
  method: string;
  path: string;
  /** "page", "api", "rpc", ... set by whoever answered the request. */
  kind: string;
  status: number;
  durationMs: number;
  attrs: TraceAttrs;
  spans: TraceSpan[];
}

export interface TraceBuffer {
  record: (trace: Trace) => void;
  entries: () => Trace[];
  get: (id: string) => Trace | undefined;
  subscribe: (listener: (trace: Trace) => void) => () => void;
  clear: () => void;
}

type ActiveTrace = {
  trace: Trace;
  t0: number;
  nextSpanId: number;
};

type TraceScope = {
  active: ActiveTrace;
  parentId: number | null;
};

const storage = new AsyncLocalStorage<TraceScope>();
let sink: TraceBuffer | null = null;
let traceCounter = 0;

const DEFAULT_CAPACITY = 500;

export function createTraceBuffer(capacity: number = DEFAULT_CAPACITY): TraceBuffer {
  const traces: Trace[] = [];
  const listeners = new Set<(trace: Trace) => void>();

  function record(trace: Trace): void {
    traces.push(trace);
    if (traces.length > capacity) traces.shift();
    for (const listener of listeners) {
      try {
        listener(trace);
      } catch {
        // A closed SSE stream must not stop the next request being recorded.
      }
    }
  }

  function subscribe(listener: (trace: Trace) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    record,
    entries: () => traces.slice(),
    get: (id) => traces.find((t) => t.id === id),
    subscribe,
    clear: () => {
      traces.length = 0;
    },
  };
}

/** Turns tracing on for this process. Only the dev server calls this. */
export function enableTracing(buffer: TraceBuffer): void {
  sink = buffer;
  (globalThis as Record<symbol, unknown>)[SQL_HOOK] = reportSql;
}

export function disableTracing(): void {
  sink = null;
  delete (globalThis as Record<symbol, unknown>)[SQL_HOOK];
}

export function isTracing(): boolean {
  return sink !== null;
}

function nextTraceId(): string {
  traceCounter += 1;
  return `${Date.now().toString(36)}-${traceCounter.toString(36)}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withHeader(res: Response, id: string): Response {
  try {
    res.headers.set(TRACE_HEADER, id);
    return res;
  } catch {
    // Response.redirect() and fetched responses have immutable headers.
    const copy = new Response(res.body, res);
    copy.headers.set(TRACE_HEADER, id);
    return copy;
  }
}

/**
 * Runs one request inside its own trace and records it when the response is
 * ready. While tracing is off this is exactly `fn()`.
 */
export async function runTraced(
  meta: { method: string; path: string },
  fn: () => Promise<Response>,
): Promise<Response> {
  const buffer = sink;
  if (buffer === null) return fn();

  const trace: Trace = {
    id: nextTraceId(),
    startedAt: Date.now(),
    method: meta.method,
    path: meta.path,
    kind: "request",
    status: 0,
    durationMs: 0,
    attrs: {},
    spans: [],
  };
  const active: ActiveTrace = { trace, t0: performance.now(), nextSpanId: 1 };

  try {
    const res = await storage.run({ active, parentId: null }, fn);
    trace.status = res.status;
    return withHeader(res, trace.id);
  } catch (error) {
    trace.status = 500;
    trace.attrs.error = errorMessage(error);
    throw error;
  } finally {
    trace.durationMs = performance.now() - active.t0;
    buffer.record(trace);
  }
}

/** The id of the trace the current request runs in, or null outside one (and with tracing off). */
export function currentTraceId(): string | null {
  return storage.getStore()?.active.trace.id ?? null;
}

function openSpan(
  scope: TraceScope,
  name: string,
  kind: SpanKind,
  startMs: number,
  attrs: TraceAttrs,
): TraceSpan {
  const { active } = scope;
  const entry: TraceSpan = {
    id: active.nextSpanId++,
    parentId: scope.parentId,
    name,
    kind,
    startMs,
    durationMs: 0,
    attrs: { ...attrs },
  };
  active.trace.spans.push(entry);
  return entry;
}

/** Times `fn` as a span of the current trace. Outside a trace it is just `fn()`. */
export function span<T>(
  name: string,
  kind: SpanKind,
  fn: () => Promise<T> | T,
  attrs: TraceAttrs = {},
): Promise<T> {
  const scope = storage.getStore();
  if (scope !== undefined) return tracedSpan(scope, name, kind, fn, attrs);
  // No async frame of its own (PRD-153): fn's promise is handed back as it is, and a
  // synchronous throw is a rejection, as from an async function.
  try {
    return Promise.resolve(fn());
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

async function tracedSpan<T>(
  scope: TraceScope,
  name: string,
  kind: SpanKind,
  fn: () => Promise<T> | T,
  attrs: TraceAttrs,
): Promise<T> {
  const start = performance.now();
  const entry = openSpan(scope, name, kind, start - scope.active.t0, attrs);
  try {
    return await storage.run({ active: scope.active, parentId: entry.id }, fn);
  } catch (error) {
    entry.attrs.error = errorMessage(error);
    throw error;
  } finally {
    entry.durationMs = performance.now() - start;
  }
}

/** Records work that was already measured and has just finished. */
export function recordSpan(
  name: string,
  kind: SpanKind,
  durationMs: number,
  attrs: TraceAttrs = {},
): void {
  const scope = storage.getStore();
  if (scope === undefined) return;
  const startMs = Math.max(0, performance.now() - scope.active.t0 - durationMs);
  openSpan(scope, name, kind, startMs, attrs).durationMs = durationMs;
}

/** Adds trace-level facts: what kind of request this was, the route, sizes. */
export function annotateTrace(update: { kind?: string; attrs?: TraceAttrs }): void {
  const scope = storage.getStore();
  if (scope === undefined) return;
  const { trace } = scope.active;
  if (update.kind !== undefined) trace.kind = update.kind;
  Object.assign(trace.attrs, update.attrs);
}

/** One SQL statement that has just run. Parameters are never passed in. */
export function reportSql(sql: string, durationMs: number, rows?: number): void {
  const attrs: TraceAttrs = { sql };
  if (rows !== undefined) attrs.rows = rows;
  recordSpan(sql.split(/\s+/, 1)[0]?.toUpperCase() ?? "SQL", "sql", durationMs, attrs);
}
