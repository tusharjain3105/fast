import { describe, expect, it } from "bun:test";

import { stripServerExports } from "../../compiler/src/index";
import type { Trace, TraceSpan } from "../../core/src/server/trace";
import {
  buildSpeedReport,
  percentile,
  suggestRenderMode,
  type SpeedPage,
} from "../src/studio/speed";

let nextId = 1;
function span(
  kind: TraceSpan["kind"],
  durationMs: number,
  parentId: number | null = null,
): TraceSpan {
  return { id: nextId++, parentId, name: kind, kind, startMs: 0, durationMs, attrs: {} };
}

function pageTrace(path: string, durationMs: number, spans: TraceSpan[], htmlBytes = 1000): Trace {
  return {
    id: `t${nextId++}`,
    startedAt: Date.now(),
    method: "GET",
    path,
    kind: "page",
    status: 200,
    durationMs,
    attrs: { htmlBytes, renderMode: "ssr" },
    spans,
  };
}

const STATIC_PAGE = `export default function About() { return <p>About us</p>; }`;
const PARAM_PAGE = `import { url } from "@fast/core";
export default function Todo() { return <p>{url.params.id}</p>; }`;
const QUERY_PAGE = `import { query } from "@fast/core";
import { listTodos } from "../../server/todos.server";
export const todos = query(() => listTodos());
export default function Todos() { return <p>{todos.data.value?.length}</p>; }`;
const SESSION_PAGE = `export default function Me() { return <p>{Fast.server.session.name}</p>; }`;

function page(overrides: Partial<SpeedPage> = {}): SpeedPage {
  return {
    path: "/about",
    file: "pages/about/page.tsx",
    renderMode: "ssr",
    declared: true,
    hasGuard: false,
    source: STATIC_PAGE,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Task 4: percentiles
// ---------------------------------------------------------------------------
describe("percentile() — nearest rank", () => {
  it("returns the value at the rank, and 0 for no samples", () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([4], 75)).toBe(4);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([4, 1, 3, 2], 75)).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Task 4: suggestions are only ever honest
// ---------------------------------------------------------------------------
describe("suggestRenderMode() — conservative", () => {
  const strip = stripServerExports;

  it("suggests static for an ssr page that reads nothing per request", () => {
    expect(suggestRenderMode(page(), strip)).toMatchObject({
      mode: "static",
      line: 'export const renderMode = "static";',
    });
  });

  it("suggests isr for a page that only reads route params", () => {
    expect(suggestRenderMode(page({ source: PARAM_PAGE }), strip)?.mode).toBe("isr");
  });

  it("never suggests for a page that loads data, reads the session or is guarded", () => {
    expect(suggestRenderMode(page({ source: QUERY_PAGE }), strip)).toBeNull();
    expect(suggestRenderMode(page({ source: SESSION_PAGE }), strip)).toBeNull();
    expect(suggestRenderMode(page({ hasGuard: true }), strip)).toBeNull();
  });

  it("never suggests a mode that is not faster than the declared one", () => {
    expect(suggestRenderMode(page({ renderMode: "static" }), strip)).toBeNull();
    expect(suggestRenderMode(page({ renderMode: "isr", source: PARAM_PAGE }), strip)).toBeNull();
  });

  it("never suggests when the layout around the page renders per request", () => {
    const layout = `export default function Layout({ children }) {
  return <main><nav>{Fast.server.session?.name}</nav>{children}</main>;
}`;
    expect(suggestRenderMode(page({ layoutSource: layout }), strip)).toBeNull();
    const quiet = `export default function Layout({ children }) { return <main>{children}</main>; }`;
    expect(suggestRenderMode(page({ layoutSource: quiet }), strip)?.mode).toBe("static");
  });

  it("reads the page, not a handler in the same file", () => {
    const unified = `export const GET = () => ({ user: Fast.server.session });\n${STATIC_PAGE}`;
    expect(suggestRenderMode(page({ source: unified }), strip)?.mode).toBe("static");
  });
});

// ---------------------------------------------------------------------------
// Task 4: the per-page report
// ---------------------------------------------------------------------------
describe("buildSpeedReport() — per page", () => {
  it("aggregates server time without compile, from that page's traces only", () => {
    const traces = [
      pageTrace("/about", 30, [span("render", 25), span("compile", 20)]),
      pageTrace("/about", 12, [span("render", 10)]),
      pageTrace("/about", 14, [span("render", 12), span("compile", 2)]),
      pageTrace("/other", 999, []),
    ];
    const [row] = buildSpeedReport([page()], traces, stripServerExports).pages;
    expect(row?.samples).toBe(3);
    // 30-20, 12-0, 14-2 → [10, 12, 12]
    expect(row?.serverP50).toBe(12);
    expect(row?.serverP75).toBe(12);
    expect(row?.htmlBytes).toBe(1000);
  });

  it("matches traces to a dynamic route by its pattern", () => {
    const traces = [pageTrace("/todos/7", 5, []), pageTrace("/todos/8", 7, [])];
    const report = buildSpeedReport(
      [page({ path: "/todos/:id", source: PARAM_PAGE, renderMode: "isr" })],
      traces,
      stripServerExports,
    );
    expect(report.pages[0]?.samples).toBe(2);
  });

  it("splits server time by self time per kind, so nested spans are not counted twice", () => {
    const mw = span("middleware", 20);
    const render = span("render", 15, mw.id);
    const sql = span("sql", 4, render.id);
    const traces = [pageTrace("/about", 22, [mw, render, sql])];
    const [row] = buildSpeedReport([page()], traces, stripServerExports).pages;
    expect(row?.breakdown).toEqual({ middleware: 5, render: 11, sql: 4, other: 2 });
  });

  it("says why a page renders the way it does", () => {
    const report = buildSpeedReport(
      [page(), page({ path: "/x", declared: false, source: QUERY_PAGE })],
      [],
      stripServerExports,
    );
    expect(report.pages[0]?.reason).toBe('Exports renderMode = "ssr".');
    expect(report.pages[1]?.reason).toBe("No renderMode export, so it defaults to ssr.");
  });

  it("counts pages per mode", () => {
    const report = buildSpeedReport(
      [page(), page({ path: "/", renderMode: "static" }), page({ path: "/y" })],
      [],
      stripServerExports,
    );
    expect(report.modes).toEqual({ static: 1, isr: 0, ppr: 0, ssr: 2 });
  });
});
