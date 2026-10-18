// Trace shapes as Studio's browser code sees them. Re-declared rather than
// imported: the server's modules are not loaded in the browser.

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

export interface TraceSpan {
  id: number;
  parentId: number | null;
  name: string;
  kind: SpanKind;
  startMs: number;
  durationMs: number;
  attrs: Record<string, string | number | boolean>;
}

export interface Trace {
  id: string;
  startedAt: number;
  method: string;
  path: string;
  kind: string;
  status: number;
  durationMs: number;
  attrs: Record<string, string | number | boolean>;
  spans: readonly TraceSpan[];
}
