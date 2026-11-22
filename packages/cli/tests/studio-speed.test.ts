import { describe, expect, it } from "bun:test";

import { stripServerExports } from "../../compiler/src/index";
import type { Trace, TraceSpan } from "../../core/src/server/trace";
import {
  buildSpeedReport,
  localImportSources,
  percentile,
  type SpeedPage,
  suggestRenderMode,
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
    file: "routes/about/page.tsx",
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
describe("percentile(): nearest rank", () => {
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
describe("suggestRenderMode(): conservative", () => {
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
    expect(suggestRenderMode(page({ layoutSources: [layout] }), strip)).toBeNull();
    const quiet = `export default function Layout({ children }) { return <main>{children}</main>; }`;
    expect(suggestRenderMode(page({ layoutSources: [quiet] }), strip)?.mode).toBe("static");
  });

  // PRD-110: every layout in the page's chain renders in the same pass.
  it("never suggests when a nested layout around the page renders per request", () => {
    const quiet = `export default function Layout({ children }) { return <main>{children}</main>; }`;
    const reads = `export default function Layout({ children }) {
  return <section>{url.query.tab}{children}</section>;
}`;
    expect(suggestRenderMode(page({ layoutSources: [quiet, reads] }), strip)).toBeNull();
  });

  it("reads the page, not a handler in the same file", () => {
    const unified = `export const GET = () => ({ user: Fast.server.session });\n${STATIC_PAGE}`;
    expect(suggestRenderMode(page({ source: unified }), strip)?.mode).toBe("static");
  });

  it("never suggests when a module the page imports loads data", () => {
    // riffline's pages called a local api() helper that wrapped fetch; reading
    // only the page, Speed called them static-safe.
    const viaHelper = `import { api } from "../../_ui/api";
export default function Thread() { void api("/api/riffs/1"); return <p>thread</p>; }`;
    const helper = `export function api(path) { return fetch(path).then((r) => r.json()); }`;
    expect(
      suggestRenderMode(page({ source: viaHelper, dependencySources: [helper] }), strip),
    ).toBeNull();
    const quiet = `export function Button({ children }) { return <button>{children}</button>; }`;
    expect(suggestRenderMode(page({ dependencySources: [quiet] }), strip)?.mode).toBe("static");
  });
});

// ---------------------------------------------------------------------------
// Following a page's local imports
// ---------------------------------------------------------------------------
describe("localImportSources(): what a page pulls in", () => {
  const files: Record<string, string> = {
    "/app/routes/riff/page.tsx": `import { api } from "../_ui/api";
import type { RiffView } from "../_ui/types";
import { Card } from "../_ui/card";
import { state } from "@fast/core";`,
    "/app/routes/_ui/api.ts": `import { base } from "./config";\nexport const api = (p) => fetch(base + p);`,
    "/app/routes/_ui/config.ts": `export const base = "";`,
    "/app/routes/_ui/card.tsx": `import { api } from "./api";\nexport const Card = () => null;`,
    "/app/routes/_ui/types.ts": `export interface RiffView { id: number }`,
  };
  const read = (path: string): string | null => files[path] ?? null;

  it("follows relative imports transitively, once each, skipping types and packages", () => {
    const sources = localImportSources(
      "/app/routes/riff/page.tsx",
      files["/app/routes/riff/page.tsx"] ?? "",
      read,
    );
    expect(sources.sort()).toEqual(
      [
        files["/app/routes/_ui/api.ts"],
        files["/app/routes/_ui/card.tsx"],
        files["/app/routes/_ui/config.ts"],
      ].sort(),
    );
  });

  it("follows a chain of any depth, stops at a loop and ignores files it cannot read", () => {
    expect(localImportSources("/app/x.tsx", `import a from "./missing";`, read)).toEqual([]);
    const chain: Record<string, string> = {};
    for (let i = 0; i < 10; i++) chain[`/c/${i}.ts`] = `import x from "./${(i + 1) % 10}";`;
    const deep = localImportSources("/c/0.ts", chain["/c/0.ts"] ?? "", (p) => chain[p] ?? null);
    expect(deep).toHaveLength(9);
  });
});

// ---------------------------------------------------------------------------
// Task 4: the per-page report
// ---------------------------------------------------------------------------
describe("buildSpeedReport(): per page", () => {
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
    // PRD-160: with no resolution in yet, an undeclared page is served ssr while it resolves.
    expect(report.pages[1]?.reason).toBe("Resolving: served ssr until Fast knows its mode.");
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

// ---------------------------------------------------------------------------
// PRD-160 task 3: the resolved mode replaces the suggestion for undeclared pages
// ---------------------------------------------------------------------------
describe("buildSpeedReport(): resolved modes", () => {
  it("auto static: the label, why, and no line to paste", () => {
    const [row] = buildSpeedReport(
      [
        page({
          renderMode: "static",
          declared: false,
          resolution: {
            mode: "static",
            source: "auto",
            frozen: [{ what: "Date.now()", at: "routes/about/page.tsx:2" }],
          },
        }),
      ],
      [],
      stripServerExports,
    ).pages;
    expect(row).toMatchObject({
      renderMode: "static",
      source: "auto",
      label: "static (auto)",
      reason: "Auto: nothing on this page reads the request or loads data, so it is built once.",
      at: null,
      frozen: [{ what: "Date.now()", at: "routes/about/page.tsx:2" }],
      suggestion: null,
    });
  });

  it("auto ssr: the blocking read with its file:line", () => {
    const [row] = buildSpeedReport(
      [
        page({
          declared: false,
          resolution: {
            mode: "ssr",
            source: "auto",
            reason: 'reads cookie "theme"',
            at: "routes/about/page.tsx:3",
          },
        }),
      ],
      [],
      stripServerExports,
    ).pages;
    expect(row).toMatchObject({
      label: "ssr (auto)",
      reason: 'Auto: reads cookie "theme".',
      at: "routes/about/page.tsx:3",
      suggestion: null,
    });
  });

  it("resolving: says so; declared: declared, never suggested", () => {
    const report = buildSpeedReport(
      [
        page({ declared: false, resolution: { mode: "ssr", source: "auto", reason: "resolving" } }),
        page({ path: "/d", resolution: { mode: "ssr", source: "declared" } }),
      ],
      [],
      stripServerExports,
    );
    expect(report.pages[0]).toMatchObject({ source: "resolving", label: "resolving" });
    expect(report.pages[1]).toMatchObject({ source: "declared", label: "ssr (declared)" });
    expect(report.pages[1]?.suggestion).toBeNull();
  });
});

describe("buildSpeedReport(): suggestions only under render.default ssr", () => {
  const OFF = { mode: "ssr", source: "auto", reason: 'render.default "ssr"' } as const;

  it('render.default "ssr": an undeclared page that reads nothing gets the static line', () => {
    const report = buildSpeedReport(
      [
        page({ declared: false, resolution: OFF }),
        page({ path: "/q", declared: false, source: QUERY_PAGE, resolution: OFF }),
        page({ path: "/d", resolution: { mode: "ssr", source: "declared" } }),
      ],
      [],
      stripServerExports,
      { renderDefault: "ssr" },
    );
    expect(report.pages[0]?.suggestion).toMatchObject({
      mode: "static",
      line: 'export const renderMode = "static";',
    });
    // Loads data: nothing is safe. Declared: the developer chose.
    expect(report.pages[1]?.suggestion).toBeNull();
    expect(report.pages[2]?.suggestion).toBeNull();
  });

  it('render.default "auto" (the default): no suggestion for any page', () => {
    const report = buildSpeedReport(
      [
        page({ declared: false, resolution: { mode: "ssr", source: "auto", reason: "x" } }),
        page({ path: "/d", resolution: { mode: "ssr", source: "declared" } }),
      ],
      [],
      stripServerExports,
    );
    expect(report.pages.map((row) => row.suggestion)).toEqual([null, null]);
  });
});
