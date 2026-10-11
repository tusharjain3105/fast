// A trace's spans laid on one time axis, in tree order. Pure, so it is unit-tested.

import { ms } from "./format";
import type { Trace, TraceSpan } from "./types";

export interface WaterfallRow {
  key: string;
  name: string;
  depth: number;
  indent: string;
  barStyle: string;
  noteStyle: string;
  fill: string;
  note: string;
}

const FILL: Record<TraceSpan["kind"], string> = {
  request: "fill-srv",
  middleware: "fill-srv-deep",
  guard: "fill-srv-deep",
  handler: "fill-srv",
  rpc: "fill-srv",
  load: "fill-srv-deep",
  compile: "fill-muted",
  render: "fill-srv",
  sql: "fill-srv-deep",
  error: "fill-err",
};

/** `routesDir` is the app-relative routes directory, as the Studio shell reports it. */
export function spanName(span: TraceSpan, routesDir = "routes"): string {
  if (span.kind === "sql" && typeof span.attrs.sql === "string") return span.attrs.sql;
  if (span.kind === "render") return "SSR render";
  // Every page file is under the routes directory, so the prefix only costs width.
  const prefix = `${routesDir}/`;
  const file = span.name.startsWith(prefix) ? span.name.slice(prefix.length) : span.name;
  if (span.kind === "load" && span.name !== "module queries") return `load ${file}`;
  if (span.kind === "compile") return `compile ${file}`;
  return span.name;
}

function spanNote(span: TraceSpan): string {
  const parts = [ms(span.durationMs)];
  if (span.kind === "render" && typeof span.attrs.renderMode === "string") {
    parts.push(span.attrs.renderMode);
  }
  if (span.kind === "sql" && typeof span.attrs.rows === "number") {
    parts.push(`${span.attrs.rows} rows`);
  }
  if (typeof span.attrs.error === "string") parts.push(span.attrs.error);
  return parts.join(" · ");
}

export function waterfall(trace: Trace, routesDir = "routes"): WaterfallRow[] {
  const total = Math.max(trace.durationMs, 0.001);
  const children = new Map<number | null, TraceSpan[]>();
  for (const s of trace.spans) {
    const siblings = children.get(s.parentId) ?? [];
    siblings.push(s);
    children.set(s.parentId, siblings);
  }

  const rows: WaterfallRow[] = [];
  const walk = (parentId: number | null, depth: number): void => {
    for (const s of (children.get(parentId) ?? []).sort((a, b) => a.startMs - b.startMs)) {
      const left = Math.min(99.5, (s.startMs / total) * 100);
      const width = Math.max(0.4, Math.min(100 - left, (s.durationMs / total) * 100));
      rows.push({
        key: String(s.id),
        name: spanName(s, routesDir),
        depth,
        indent: `${depth * 14}px`,
        barStyle: `left: ${left}%; width: ${width}%`,
        // Past two thirds of the axis the note reads to the left of its bar.
        noteStyle:
          left + width > 66
            ? `right: calc(${100 - left}% + 6px)`
            : `left: calc(${left + width}% + 6px)`,
        fill: FILL[s.kind],
        note: spanNote(s),
      });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

export function ticks(trace: Trace): string[] {
  return [0, 0.25, 0.5, 0.75, 1].map((f) => (f === 0 ? "0" : ms(trace.durationMs * f)));
}
