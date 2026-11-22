// Dev only (PRD-85 FR3): what the mini studio shows, worked out from the bridge's messages and
// the traces Studio serves. No DOM here, so all of it is unit-tested.

import type { GraphNode, GraphSnapshot } from "../graph";
import type { ActionMessage } from "../live";

/** The parts of a Studio trace (`GET /__studio/api/traces/:id`) the mini studio reads. */
export interface TraceLite {
  id: string;
  status: number;
  durationMs: number;
  attrs: Record<string, string | number | boolean>;
  spans: {
    kind: string;
    name: string;
    startMs: number;
    durationMs: number;
    attrs: Record<string, string | number | boolean>;
  }[];
}

export type ChainKind = "event" | "rpc" | "nav" | "sql" | "signal" | "dom";

export interface ChainRow {
  kind: ChainKind;
  label: string;
  detail: string;
  /** Milliseconds from the event. */
  at: number;
  /** A file:line to open, when the row has one. */
  src: string | null;
  trace: string | null;
}

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface Mismatch {
  /** "text", or the control flow ("Show", "For", ...), or the whole message when unknown. */
  what: string;
  /** The text binding's marker id, for a text mismatch. */
  marker: string | null;
  /** file:line, when the runtime names it. */
  loc: string | null;
  server: string | null;
  browser: string | null;
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/** "server/trace.server.ts#addVisit" -> "addVisit". */
function fnName(fn: unknown): string | null {
  if (typeof fn !== "string" || fn === "") return null;
  return fn.slice(fn.lastIndexOf("#") + 1);
}

/** A call's readable name: the server function from its trace, else what the bridge saw. */
function callName(
  call: ActionMessage["calls"][number],
  traces: ReadonlyMap<string, TraceLite>,
): string {
  const trace = call.trace === null ? undefined : traces.get(call.trace);
  return fnName(trace?.attrs.fn) ?? call.name;
}

export function actionTitle(action: ActionMessage, traces: ReadonlyMap<string, TraceLite>): string {
  const first = action.calls[0];
  if (first !== undefined && first.kind === "rpc") {
    const name = callName(first, traces);
    if (first.trace !== null && traces.has(first.trace)) return name;
  }
  if (first !== undefined && first.kind === "nav") return `navigate ${first.name}`;
  return `${action.event.type} ${action.event.tag}`;
}

/**
 * From the event to its last effect: the latest call end, signal write or patch. The bridge's
 * own `ms` also counts the quiet frames it waits before closing an action, which are not the
 * app's time. Falls back to it when nothing was recorded with an offset.
 */
export function actionSpan(action: ActionMessage): number {
  const ends = [
    ...action.calls.map((call) => call.at + (call.ms ?? 0)),
    ...action.writes.map((write) => write.at),
    ...action.patches.nodes.map((node) => node.at),
  ];
  return round(ends.length === 0 ? action.ms : Math.max(...ends));
}

/** Client time before the first server call, the server calls, and client time after. */
export function actionBar(action: ActionMessage): {
  before: number;
  server: number;
  after: number;
} {
  const span = actionSpan(action);
  if (action.calls.length === 0) return { before: span, server: 0, after: 0 };
  const start = Math.min(...action.calls.map((call) => call.at));
  const end = Math.max(...action.calls.map((call) => call.at + (call.ms ?? 0)));
  return {
    before: round(start),
    server: round(end - start),
    after: round(Math.max(0, span - end)),
  };
}

function shortValue(value: unknown): string {
  const text = typeof value === "string" ? JSON.stringify(value) : (JSON.stringify(value) ?? "");
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/** The causal chain of one action, in time order: event, calls with their sql, writes, patches. */
export function chainRows(
  action: ActionMessage,
  traces: ReadonlyMap<string, TraceLite>,
): ChainRow[] {
  const rows: ChainRow[] = [
    {
      kind: "event",
      label: `${action.event.type} ${action.event.tag}`,
      detail: action.event.src ?? "",
      at: 0,
      src: action.event.src,
      trace: null,
    },
  ];
  for (const call of action.calls) {
    const status = call.status === null ? "pending" : String(call.status);
    rows.push({
      kind: call.kind,
      label: callName(call, traces),
      detail: `${status}${call.ms === null ? "" : ` · ${round(call.ms)} ms`}`,
      at: call.at,
      src: null,
      trace: call.trace,
    });
    const trace = call.trace === null ? undefined : traces.get(call.trace);
    for (const span of trace?.spans ?? []) {
      if (span.kind !== "sql") continue;
      rows.push({
        kind: "sql",
        label: String(span.attrs.sql ?? span.name),
        detail: `${round(span.durationMs)} ms`,
        at: round(call.at + span.startMs),
        src: null,
        trace: call.trace,
      });
    }
  }
  for (const write of action.writes) {
    rows.push({
      kind: "signal",
      label: write.name ?? write.id,
      detail: `${shortValue(write.old)} → ${shortValue(write.new)}`,
      at: write.at,
      src: null,
      trace: null,
    });
  }
  if (action.patches.count > 0) {
    const first = action.patches.nodes[0];
    rows.push({
      kind: "dom",
      label: `${action.patches.count} ${action.patches.count === 1 ? "patch" : "patches"}`,
      detail: action.patches.nodes.map((node) => node.src).join(", "),
      at: first?.at ?? action.ms,
      src: first?.src ?? null,
      trace: null,
    });
  }
  // Stable for equal offsets, so a write keeps its place after the call it came from.
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => a.row.at - b.row.at || a.index - b.index)
    .map(({ row }) => row);
}

const TEXT_MISMATCH =
  /^\[fast\] hydration mismatch \(text ([^)]+)\): server (.*) != client (.*?)(?: — patched)?$/s;
const FLOW_MISMATCH =
  /^\[fast\] hydration mismatch: (\S+) at ([^,\n]+)(?:,[^\n]*)?\n\s*server: (.*?), browser: (.*?);/s;
const MISMATCH_PREFIX = /^\[fast\] hydration mismatch:?\s*/;

/** One hydration mismatch warning, as the runtime prints it. */
export function parseMismatch(text: string): Mismatch {
  const asText = TEXT_MISMATCH.exec(text);
  if (asText !== null) {
    return {
      what: "text",
      marker: asText[1] ?? null,
      loc: null,
      server: asText[2] ?? null,
      browser: asText[3] ?? null,
    };
  }
  const asFlow = FLOW_MISMATCH.exec(text);
  if (asFlow !== null) {
    return {
      what: asFlow[1] ?? "",
      marker: null,
      loc: asFlow[2] ?? null,
      server: asFlow[3] ?? null,
      browser: asFlow[4] ?? null,
    };
  }
  const firstLine = text.split("\n")[0] ?? text;
  return {
    what: firstLine.replace(MISMATCH_PREFIX, ""),
    marker: null,
    loc: null,
    server: null,
    browser: null,
  };
}

/** "routes/a.tsx:30" (or "routes/a.tsx:30:5") -> { file, line }; no line opens at the top. */
export function parseSource(src: string): { file: string; line: number } {
  const match = /^(.*?):(\d+)(?::\d+)?$/.exec(src);
  if (match === null) return { file: src, line: 1 };
  return { file: match[1] ?? src, line: Number(match[2]) };
}

export function componentName(id: string | null): string {
  if (id === null || id === "") return "element";
  return id.slice(id.lastIndexOf("#") + 1);
}

export function nearestCorner(x: number, y: number, width: number, height: number): Corner {
  const vertical = y < height / 2 ? "top" : "bottom";
  const horizontal = x < width / 2 ? "left" : "right";
  return `${vertical}-${horizontal}`;
}

function luminance(color: string): number | null {
  const parts = /rgba?\(([^)]+)\)/
    .exec(color)?.[1]
    ?.split(",")
    .map((part) => Number(part.trim()));
  if (parts === undefined || parts.length < 3) return null;
  const [r = 0, g = 0, b = 0, a = 1] = parts;
  // A transparent background shows the canvas behind it: no say either way.
  if (a === 0) return null;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Whether the page is dark: its background when it paints one, else its `color-scheme`
 * (`light dark` follows the OS). Light unless the page says otherwise.
 */
export function pageIsDark(colorScheme: string, background: string, prefersDark: boolean): boolean {
  const lum = luminance(background);
  if (lum !== null) return lum < 0.4;
  const schemes = colorScheme.split(/\s+/);
  if (schemes.includes("dark") && schemes.includes("light")) return prefersDark;
  return schemes.includes("dark");
}

/** The signals a component declares, and those its own computes read, in that order. */
export function signalsOf(component: string, snapshot: GraphSnapshot): GraphNode[] {
  const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const own = snapshot.nodes.filter((node) => Object.is(node.component, component));
  const seen = new Set(own.map((node) => node.id));
  const read: GraphNode[] = [];
  for (const edge of snapshot.edges) {
    if (!seen.has(edge.to) || seen.has(edge.from)) continue;
    const producer = byId.get(edge.from);
    if (producer === undefined) continue;
    seen.add(producer.id);
    read.push(producer);
  }
  return [...own, ...read];
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–";
  return `${round(ms)} ms`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "–";
  if (bytes < 1024) return `${bytes} B`;
  return `${round(bytes / 1024)} kB`;
}

export function formatValue(value: unknown): string {
  return shortValue(value);
}

const MODE_WORDS: Record<string, string> = {
  static: "Built once, the same HTML for everyone",
  isr: "Cached per URL, refreshed in the background",
  ppr: "A static shell, its dynamic parts streamed per request",
  ssr: "Rendered on the server for every request",
  csr: "Rendered in the browser",
};

export function modeWords(mode: string | null): string {
  if (mode === null) return "Render mode not known yet";
  return MODE_WORDS[mode] ?? mode;
}

/** The pill's mode: `static (auto)`, `ssr (declared)`, `resolving`, or the bare mode. */
export function modeLabel(mode: string | null, source: string | null | undefined): string | null {
  if (mode === null) return null;
  if (source === "resolving") return "resolving";
  if (source === "auto" || source === "declared") return `${mode} (${source})`;
  return mode;
}

export const MODES = ["static", "isr", "ppr", "ssr"] as const;
