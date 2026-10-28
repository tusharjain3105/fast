// Studio's Speed view (PRD-81 task 4): how fast each page renders in this dev
// server, what render mode it uses and why, and whether a faster mode is safe.
//
// Numbers come from the trace buffer, so they are dev timings: compile time is
// taken out, but the server is still the dev server. Suggestions come from
// detectRenderMode() on the page source with route handlers stripped (PRD-38),
// and are only made when nothing on the page could need a per-request render.

import { dirname, resolve as resolvePath } from "node:path";

import type { RenderMode } from "../../../core/src/router/routes";
import type { SpanKind, Trace } from "../../../core/src/server/trace";
import { detectRenderMode } from "../../../core/src/ssr/auto-detect";

export type StripServerExports = (filename: string, source: string) => { code: string };

export interface SpeedPage {
  path: string;
  /** Project-relative. */
  file: string;
  renderMode: RenderMode;
  /** False when the page has no renderMode export and defaults to ssr. */
  declared: boolean;
  hasGuard: boolean;
  source: string;
  /** Every _layout.tsx around the page, outermost first; each renders in the same pass. */
  layoutSources?: string[];
  /** Every local module the page imports, transitively (see localImportSources). */
  dependencySources?: string[];
}

export interface RenderModeSuggestion {
  mode: RenderMode;
  why: string;
  line: string;
}

export type SpeedBreakdown = Partial<Record<SpanKind | "other", number>>;

export interface SpeedRow {
  path: string;
  file: string;
  renderMode: RenderMode;
  reason: string;
  samples: number;
  serverP50: number;
  serverP75: number;
  htmlBytes: number | null;
  /** Average self time per span kind, compile excluded. */
  breakdown: SpeedBreakdown;
  suggestion: RenderModeSuggestion | null;
}

export interface SpeedReport {
  pages: SpeedRow[];
  modes: Record<RenderMode, number>;
}

// Fastest first: a suggestion must move left in this list.
const MODE_ORDER: readonly RenderMode[] = ["static", "isr", "ppr", "ssr"];

// detectRenderMode() reads reactivity, not data. A page that loads data or calls
// the server can still need a fresh render on every request.
const LOADS_DATA = /\bquery\s*\(|\brpc\b|\.server["']|\bFast\.server\b|\bfetch\s*\(/;

const WHY: Partial<Record<RenderMode, string>> = {
  static:
    "Nothing on this page reads the request: no session, cookies, headers or params. " +
    "The same HTML goes to every visitor, so it can be built once.",
  isr: "It only depends on its route params, so each one can be rendered once, cached and refreshed.",
};

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)] ?? 0;
}

export function suggestRenderMode(
  page: SpeedPage,
  strip: StripServerExports,
): RenderModeSuggestion | null {
  if (page.hasGuard) return null;
  const { code } = strip(page.file, page.source);
  if (LOADS_DATA.test(code)) return null;
  // The layouts render in the same pass, so a layout that reads the request or
  // loads data holds every page under it to ssr. Its own UI state does not.
  for (const source of page.layoutSources ?? []) {
    const layout = strip("_layout.tsx", source).code;
    if (LOADS_DATA.test(layout) || /\burl\.(params|query)\b/.test(layout)) return null;
  }
  // A helper the page imports can load data where the page shows only a call
  // to it (riffline's api() wrapped fetch). Any local module that loads data
  // blocks a suggestion, even one that only does it on a click: never wrong
  // beats sometimes useful.
  if ((page.dependencySources ?? []).some((source) => LOADS_DATA.test(source))) return null;
  const detected = detectRenderMode(code);
  if (MODE_ORDER.indexOf(detected) >= MODE_ORDER.indexOf(page.renderMode)) return null;
  const why = WHY[detected];
  if (why === undefined) return null;
  return { mode: detected, why, line: `export const renderMode = "${detected}";` };
}

// A relative value import (`import x from "./y"`, `export ... from "./y"`,
// `import("./y")`). Type-only imports carry no code and are skipped.
const LOCAL_IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^"';]*?\bfrom\s*["'](\.{1,2}\/[^"']+)["']|\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)|(?:^|\n)\s*import\s*["'](\.{1,2}\/[^"']+)["']/g;

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/**
 * The source of every local module `entryFile` imports, transitively, each once,
 * up to `maxDepth` levels. `read` returns a file's text, or null when there is none.
 */
export function localImportSources(
  entryFile: string,
  entrySource: string,
  read: (absolutePath: string) => string | null,
  maxDepth = 4,
): string[] {
  const seen = new Set<string>([entryFile]);
  const out: string[] = [];
  const visit = (file: string, source: string, depth: number): void => {
    if (depth >= maxDepth) return;
    for (const match of source.matchAll(LOCAL_IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (specifier === undefined) continue;
      const base = resolvePath(dirname(file), specifier);
      for (const ext of EXTENSIONS) {
        const candidate = base + ext;
        if (seen.has(candidate)) break;
        const text = read(candidate);
        if (text === null) continue;
        seen.add(candidate);
        out.push(text);
        visit(candidate, text, depth + 1);
        break;
      }
    }
  };
  visit(entryFile, entrySource, 0);
  return out;
}

function matchesPattern(pattern: string, pathname: string): boolean {
  const want = pattern.split("/").filter(Boolean);
  const got = pathname.split("/").filter(Boolean);
  for (let i = 0; i < want.length; i++) {
    const segment = want[i];
    if (segment === "*") return true;
    if (got[i] === undefined) return false;
    if (!segment?.startsWith(":") && segment !== got[i]) return false;
  }
  return want.length === got.length;
}

function compileMs(trace: Trace): number {
  return trace.spans.reduce((sum, s) => (s.kind === "compile" ? sum + s.durationMs : sum), 0);
}

function selfTimes(trace: Trace): SpeedBreakdown {
  const childTime = new Map<number, number>();
  let topLevel = 0;
  for (const s of trace.spans) {
    if (s.parentId === null) topLevel += s.durationMs;
    else childTime.set(s.parentId, (childTime.get(s.parentId) ?? 0) + s.durationMs);
  }
  const out: SpeedBreakdown = {};
  for (const s of trace.spans) {
    if (s.kind === "compile") continue;
    const self = Math.max(0, s.durationMs - (childTime.get(s.id) ?? 0));
    out[s.kind] = (out[s.kind] ?? 0) + self;
  }
  out.other = Math.max(0, trace.durationMs - topLevel);
  return out;
}

function averageBreakdown(traces: readonly Trace[]): SpeedBreakdown {
  if (traces.length === 0) return {};
  const sum: SpeedBreakdown = {};
  for (const trace of traces) {
    for (const [kind, ms] of Object.entries(selfTimes(trace)) as [keyof SpeedBreakdown, number][]) {
      sum[kind] = (sum[kind] ?? 0) + ms;
    }
  }
  const avg: SpeedBreakdown = {};
  for (const [kind, ms] of Object.entries(sum) as [keyof SpeedBreakdown, number][]) {
    avg[kind] = Math.round((ms / traces.length) * 100) / 100;
  }
  return avg;
}

function reasonFor(page: SpeedPage): string {
  return page.declared
    ? `Exports renderMode = "${page.renderMode}".`
    : "No renderMode export, so it defaults to ssr.";
}

export function buildSpeedReport(
  pages: readonly SpeedPage[],
  traces: readonly Trace[],
  strip: StripServerExports,
): SpeedReport {
  const modes: Record<RenderMode, number> = { static: 0, isr: 0, ppr: 0, ssr: 0 };
  const rows = pages.map((page): SpeedRow => {
    modes[page.renderMode] += 1;
    const mine = traces.filter(
      (t) => t.kind === "page" && t.status < 500 && matchesPattern(page.path, t.path),
    );
    const server = mine.map((t) => Math.max(0, t.durationMs - compileMs(t)));
    const latest = mine.at(-1);
    return {
      path: page.path,
      file: page.file,
      renderMode: page.renderMode,
      reason: reasonFor(page),
      samples: mine.length,
      serverP50: percentile(server, 50),
      serverP75: percentile(server, 75),
      htmlBytes: typeof latest?.attrs.htmlBytes === "number" ? latest.attrs.htmlBytes : null,
      breakdown: averageBreakdown(mine),
      suggestion: suggestRenderMode(page, strip),
    };
  });
  return { pages: rows, modes };
}
