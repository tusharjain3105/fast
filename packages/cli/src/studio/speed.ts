// Studio's Speed view (PRD-81 task 4): how fast each page renders in this dev
// server, what render mode it uses and why, and whether a faster mode is safe.
// PRD-160: an undeclared page shows the mode Fast resolved and the reason. Only under
// render.default "ssr", where nothing is resolved, does an undeclared page get a line.
//
// Numbers come from the trace buffer, so they are dev timings: compile time is
// taken out, but the server is still the dev server. Suggestions come from
// detectRenderMode() on the page source with route handlers stripped (PRD-38),
// and are only made when nothing on the page could need a per-request render.

import type { RenderMode } from "../../../core/src/router/routes";
import type { SpanKind, Trace } from "../../../core/src/server/trace";
import { detectRenderMode } from "../../../core/src/ssr/auto-detect";
import type { FrozenRead } from "../frozen-values";
import {
  modeSource,
  renderModeLabel,
  type RenderModeResolution,
  RESOLVING,
} from "../resolved-render-mode";
import { LOADS_DATA, type StripServerExports } from "../source-loads";

export { localImportSources } from "../source-loads";
export type { StripServerExports } from "../source-loads";

export interface SpeedPage {
  path: string;
  /** Project-relative. */
  file: string;
  renderMode: RenderMode;
  /** False when the page has no renderMode export: Fast resolves it (PRD-160). */
  declared: boolean;
  /** The page's resolution as the dev server serves it (cachedRenderMode). */
  resolution?: RenderModeResolution;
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
  /** declared, auto, or resolving (served ssr until the first resolution lands). */
  source: "declared" | "auto" | "resolving";
  /** "static (auto)", "ssr (declared)", "resolving". */
  label: string;
  reason: string;
  /** Where auto's blocking read or load is, as an app-relative file:line. */
  at: string | null;
  /** A static page's clock and random reads, frozen at build (PRD-160 FR4). */
  frozen: FrozenRead[] | null;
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
// the server can still need a fresh render on every request: LOADS_DATA, shared
// with the render-mode resolver (PRD-160).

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

function resolutionOf(page: SpeedPage): RenderModeResolution {
  if (page.resolution !== undefined) return page.resolution;
  return page.declared
    ? { mode: page.renderMode, source: "declared" }
    : { mode: page.renderMode, source: "auto", reason: RESOLVING };
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function reasonFor(page: SpeedPage, resolution: RenderModeResolution): string {
  if (page.declared || resolution.source === "declared") {
    return `Exports renderMode = "${resolution.mode}".`;
  }
  if (Object.is(resolution.reason, RESOLVING)) {
    return "Resolving: served ssr until Fast knows its mode.";
  }
  if (resolution.reason !== undefined) return `Auto: ${sentence(resolution.reason)}`;
  return resolution.mode === "static"
    ? "Auto: nothing on this page reads the request or loads data, so it is built once."
    : `Auto: ${resolution.mode}.`;
}

export interface SpeedOptions {
  /** fast.config.ts render.default. Only "ssr" leaves undeclared pages a line to paste. */
  renderDefault?: "auto" | "ssr";
}

export function buildSpeedReport(
  pages: readonly SpeedPage[],
  traces: readonly Trace[],
  strip: StripServerExports,
  options: SpeedOptions = {},
): SpeedReport {
  // Under "auto" Fast resolves each undeclared page itself; a declared mode is the developer's.
  const suggests = Object.is(options.renderDefault, "ssr");
  const modes: Record<RenderMode, number> = { static: 0, isr: 0, ppr: 0, ssr: 0 };
  const rows = pages.map((page): SpeedRow => {
    const resolution = resolutionOf(page);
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
      source: page.declared ? "declared" : modeSource(resolution),
      label: renderModeLabel(page.declared ? { ...resolution, source: "declared" } : resolution),
      reason: reasonFor(page, resolution),
      at: page.declared ? null : (resolution.at ?? null),
      frozen: resolution.frozen ?? null,
      samples: mine.length,
      serverP50: percentile(server, 50),
      serverP75: percentile(server, 75),
      htmlBytes: typeof latest?.attrs.htmlBytes === "number" ? latest.attrs.htmlBytes : null,
      breakdown: averageBreakdown(mine),
      suggestion: suggests && !page.declared ? suggestRenderMode(page, strip) : null,
    };
  });
  return { pages: rows, modes };
}
