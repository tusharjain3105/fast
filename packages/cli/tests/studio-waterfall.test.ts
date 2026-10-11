import { describe, expect, it } from "bun:test";

import { ago, bytes, curlFor, ms } from "../src/studio/ui/format";
import type { Trace, TraceSpan } from "../src/studio/ui/types";
import { spanName, ticks, waterfall } from "../src/studio/ui/waterfall";

function span(over: Partial<TraceSpan> & Pick<TraceSpan, "id" | "kind">): TraceSpan {
  return { parentId: null, name: over.kind, startMs: 0, durationMs: 1, attrs: {}, ...over };
}

function trace(spans: TraceSpan[], durationMs = 10): Trace {
  return {
    id: "t",
    startedAt: 0,
    method: "GET",
    path: "/",
    kind: "page",
    status: 200,
    durationMs,
    attrs: {},
    spans,
  };
}

// ---------------------------------------------------------------------------
// Task 3: the waterfall puts every span on one axis, in tree order
// ---------------------------------------------------------------------------
describe("waterfall() — layout", () => {
  it("orders each parent before its children, by start time", () => {
    const rows = waterfall(
      trace([
        span({ id: 3, kind: "render", startMs: 5, durationMs: 4 }),
        span({
          id: 1,
          kind: "middleware",
          name: "routes/_middleware.ts",
          startMs: 0,
          durationMs: 4,
        }),
        span({ id: 4, kind: "sql", parentId: 3, startMs: 6, attrs: { sql: "SELECT 1", rows: 1 } }),
        span({ id: 2, kind: "load", parentId: 1, name: "routes/page.tsx", startMs: 1 }),
      ]),
    );
    expect(rows.map((r) => [r.name, r.depth])).toEqual([
      ["routes/_middleware.ts", 0],
      ["load page.tsx", 1],
      ["SSR render", 0],
      ["SELECT 1", 1],
    ]);
    expect(rows[1]?.indent).toBe("14px");
  });

  it("places bars by start and duration as a share of the trace", () => {
    const [row] = waterfall(trace([span({ id: 1, kind: "render", startMs: 2.5, durationMs: 5 })]));
    expect(row?.barStyle).toBe("left: 25%; width: 50%");
  });

  it("keeps a zero-length span visible, and never past the axis", () => {
    const rows = waterfall(
      trace([
        span({ id: 1, kind: "sql", startMs: 3, durationMs: 0 }),
        span({ id: 2, kind: "render", startMs: 9, durationMs: 5 }),
      ]),
    );
    expect(rows[0]?.barStyle).toBe("left: 30%; width: 0.4%");
    expect(rows[1]?.barStyle).toBe("left: 90%; width: 10%");
  });

  it("puts a note right of its bar, or left of it near the end of the axis", () => {
    const rows = waterfall(
      trace([
        span({ id: 1, kind: "load", startMs: 0, durationMs: 2 }),
        span({ id: 2, kind: "render", startMs: 6, durationMs: 4, attrs: { renderMode: "ssr" } }),
      ]),
    );
    expect(rows[0]?.noteStyle).toBe("left: calc(20% + 6px)");
    expect(rows[1]?.noteStyle).toBe("right: calc(40% + 6px)");
    expect(rows[1]?.note).toBe("4.0ms · ssr");
  });

  it("names spans for reading: SQL by its text, files without routes/", () => {
    expect(
      spanName(span({ id: 1, kind: "sql", name: "SELECT", attrs: { sql: "SELECT * FROM t" } })),
    ).toBe("SELECT * FROM t");
    expect(spanName(span({ id: 1, kind: "compile", name: "routes/_layout.tsx" }))).toBe(
      "compile _layout.tsx",
    );
    expect(spanName(span({ id: 1, kind: "load", name: "module queries" }))).toBe("module queries");
    // A configured routesDir is the prefix stripped, not a literal routes/.
    expect(spanName(span({ id: 1, kind: "compile", name: "src/app/_layout.tsx" }), "src/app")).toBe(
      "compile _layout.tsx",
    );
    expect(spanName(span({ id: 1, kind: "compile", name: "routes/_layout.tsx" }), "src/app")).toBe(
      "compile routes/_layout.tsx",
    );
  });

  it("marks five ticks across the trace", () => {
    expect(ticks(trace([], 8))).toEqual(["0", "2.0ms", "4.0ms", "6.0ms", "8.0ms"]);
  });
});

describe("format — the numbers Studio prints", () => {
  it("formats durations, sizes and ages", () => {
    expect([ms(0.01), ms(0.43), ms(12.4), ms(240), ms(1530)]).toEqual([
      "<0.1ms",
      "0.4ms",
      "12ms",
      "240ms",
      "1.5s",
    ]);
    expect([bytes(512), bytes(17_400), bytes(3_200_000)]).toEqual(["512 B", "17 KB", "3.1 MB"]);
    expect(ago(1000, 2000)).toBe("just now");
    expect(ago(0, 125_000)).toBe("2 min ago");
  });

  it("quotes a curl body safely", () => {
    expect(
      curlFor("POST", "http://x/a", { "Content-Type": "application/json" }, `{"n":"it's"}`),
    ).toBe(`curl -X POST -H 'Content-Type: application/json' -d '{"n":"it'\\''s"}' 'http://x/a'`);
  });
});
