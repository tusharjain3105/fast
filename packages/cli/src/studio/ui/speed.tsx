// Speed (PRD-81 task 4): how fast each page renders in this dev server, its
// render mode and why, and a faster mode when one is provably safe.

import { compute, For, Show, state } from "@fast/core";

import { CheckIcon, CopyIcon } from "./icons";
import { activeView, ago, bytes, copyText, getJson, ms, postJson, traces, view } from "./shared";

type RenderMode = "static" | "isr" | "ppr" | "ssr";

interface SpeedRow {
  path: string;
  file: string;
  renderMode: RenderMode;
  /** PRD-160: declared, auto, or resolving. */
  source?: "declared" | "auto" | "resolving";
  /** "static (auto)", "ssr (declared)", "resolving". */
  label?: string;
  reason: string;
  at?: string | null;
  frozen?: readonly { readonly what: string; readonly at: string }[] | null;
  samples: number;
  serverP50: number;
  serverP75: number;
  htmlBytes: number | null;
  breakdown: Record<string, number>;
  suggestion: { mode: RenderMode; why: string; line: string } | null;
}

interface SpeedReport {
  pages: SpeedRow[];
  modes: Record<RenderMode, number>;
}

const MODES: { id: RenderMode; desc: string; build: number; when: string; tone: string }[] = [
  {
    id: "static",
    desc: "Built once. Every visitor gets the same HTML.",
    build: 100,
    when: "rendered once, then served as is",
    tone: "tone-ok",
  },
  {
    id: "isr",
    desc: "Rendered on first visit per param, cached, refreshed on a timer.",
    build: 80,
    when: "rendered on first visit, then cached",
    tone: "tone-srv",
  },
  {
    id: "ppr",
    desc: "A prebuilt shell is sent at once; the dynamic parts stream in.",
    build: 60,
    when: "shell once, holes per request",
    tone: "tone-sig",
  },
  {
    id: "ssr",
    desc: "Rendered fresh on every request. Needed when the page reads the user.",
    build: 0,
    when: "rendered per request",
    tone: "tone-plain",
  },
];

const TONE: Record<RenderMode, string> = {
  static: "tone-ok",
  isr: "tone-srv",
  ppr: "tone-sig",
  ssr: "tone-plain",
};

// Self time by span kind. Labels say what the developer can change.
const BREAKDOWN: { kind: string; label: string; fill: string }[] = [
  { kind: "middleware", label: "middleware", fill: "fill-srv-deep" },
  { kind: "load", label: "page module and queries", fill: "fill-srv" },
  { kind: "render", label: "SSR render", fill: "fill-sig" },
  { kind: "sql", label: "SQL", fill: "fill-sig-deep" },
  { kind: "handler", label: "handler", fill: "fill-srv" },
  { kind: "other", label: "framework", fill: "fill-muted" },
];

const report = state<SpeedReport | null>(null);
const loadedAt = state(0);
const picked = state<string | null>(null);
const measuring = state(false);
const copied = state(false);
const tick = state(Date.now());

async function refresh(): Promise<void> {
  try {
    report.value = await getJson<SpeedReport>("/api/speed");
    loadedAt.value = Date.now();
  } catch {
    // The view keeps the last report; a dev server mid-restart answers again shortly.
  }
}

// Fresh numbers whenever the view opens, and as page requests arrive while it is open.
activeView.subscribe((v) => {
  if (v === "speed") void refresh();
});
if (activeView.value === "speed") void refresh();
let lastPageTraces = 0;
traces.subscribe((list) => {
  const count = list.filter((t) => t.kind === "page").length;
  if (count !== lastPageTraces && activeView.value === "speed") void refresh();
  lastPageTraces = count;
});
setInterval(() => (tick.value = Date.now()), 15_000);

const rows = compute(() => report.value?.pages ?? []);
const current = compute(
  () =>
    rows.value.find((r) => r.path === picked.value) ??
    rows.value.find((r) => r.suggestion) ??
    rows.value[0] ??
    null,
);

// Pages without params can be measured by requesting them; five each is enough for a p75.
async function measure(): Promise<void> {
  measuring.value = true;
  try {
    for (const row of rows.value.filter((r) => !r.path.includes(":") && !r.path.includes("*"))) {
      for (let i = 0; i < 5; i++) await fetch(row.path, { headers: { Accept: "text/html" } });
    }
    await refresh();
  } finally {
    measuring.value = false;
  }
}

export function SpeedActions(): Node {
  return (
    <button
      type="button"
      className="btn btn-primary"
      disabled={measuring}
      title="Request every page without params five times, then re-read the numbers"
      onClick={() => void measure()}
    >
      {compute(() => (measuring.value ? "Measuring…" : "Measure"))}
    </button>
  ) as Node;
}

function headline(): { label: string; value: string; foot: string }[] {
  const list = rows.value;
  const measured = list.filter((r) => r.samples > 0);
  const slowest = measured.slice().sort((a, b) => b.serverP75 - a.serverP75)[0];
  const largest = list
    .filter((r) => r.htmlBytes !== null)
    .sort((a, b) => (b.htmlBytes ?? 0) - (a.htmlBytes ?? 0))[0];
  const allP75 = measured.map((r) => r.serverP75).sort((a, b) => a - b);
  const p75 = allP75[Math.max(0, Math.ceil(allP75.length * 0.75) - 1)];
  const suggestions = list.filter((r) => r.suggestion).length;
  return [
    {
      label: "Server time, p75 across pages",
      value: p75 === undefined ? "–" : ms(p75),
      foot: `${measured.reduce((n, r) => n + r.samples, 0)} requests, compile excluded`,
    },
    {
      label: "Slowest page, p75",
      value: slowest === undefined ? "–" : ms(slowest.serverP75),
      foot: slowest?.path ?? "nothing measured yet",
    },
    {
      label: "Largest HTML",
      value: largest?.htmlBytes == null ? "–" : bytes(largest.htmlBytes),
      foot: largest?.path ?? "nothing measured yet",
    },
    {
      label: "Faster modes available",
      value: String(suggestions),
      foot:
        suggestions === 0
          ? "every page uses its fastest safe mode"
          : "select a page to see the line",
    },
  ];
}

function verdict(row: SpeedRow): { text: string; tone: string } {
  if (row.suggestion) return { text: "slower than it needs", tone: "tone-warn" };
  if (row.samples === 0) return { text: "not measured", tone: "tone-plain" };
  return { text: "ok", tone: "tone-ok" };
}

function PageTable(): Node {
  return (
    <section className="card scroll-x" aria-label="Pages">
      <div className="table-min">
        <div className="table-row th" role="presentation">
          <span>page</span>
          <span>render mode</span>
          <span>p50</span>
          <span>p75</span>
          <span>HTML</span>
          <span>samples</span>
          <span>verdict</span>
        </div>
        <For each={rows}>
          {(r: SpeedRow) =>
            (
              <button
                type="button"
                key={r.path}
                className="table-row"
                aria-pressed={compute(() => Boolean(current.value?.path === r.path))}
                onClick={() => (picked.value = r.path)}
              >
                <span style="font-size: 13px">{r.path}</span>
                <span style="display: flex; align-items: center; gap: 6px">
                  <span
                    className={`chip ${TONE[r.renderMode]}`}
                    style="font-size: 12px; padding: 2px 8px"
                  >
                    {r.label ?? r.renderMode}
                  </span>
                  <span className="muted" style="font-size: 11px">
                    {r.suggestion ? `could be ${r.suggestion.mode}` : ""}
                  </span>
                </span>
                <span>{r.samples === 0 ? "–" : ms(r.serverP50)}</span>
                <span>{r.samples === 0 ? "–" : ms(r.serverP75)}</span>
                <span>{r.htmlBytes === null ? "–" : bytes(r.htmlBytes)}</span>
                <span>{String(r.samples)}</span>
                <span
                  className={`pill-sm ${verdict(r).tone}`}
                  style="justify-self: start; font-family: Geist, sans-serif"
                >
                  {verdict(r).text}
                </span>
              </button>
            ) as Node
          }
        </For>
      </div>
    </section>
  ) as Node;
}

function Breakdown({ row }: { row: SpeedRow }): Node {
  const parts = BREAKDOWN.map((b) => ({ ...b, ms: row.breakdown[b.kind] ?? 0 })).filter(
    (b) => b.ms > 0,
  );
  const total = parts.reduce((n, p) => n + p.ms, 0);
  if (total === 0) {
    return (<p className="prose">Open this page once and its time breaks down here.</p>) as Node;
  }
  return (
    <div style="display: flex; flex-direction: column; gap: 8px">
      <div className="split tall">
        {parts.map(
          (p) => (<span className={p.fill} style={`width: ${(p.ms / total) * 100}%`} />) as Node,
        )}
      </div>
      <div className="legend">
        {parts.map(
          (p) =>
            (
              <span>
                <span className={`swatch ${p.fill}`} />
                {p.label} <span className="mono muted">{ms(p.ms)}</span>
              </span>
            ) as Node,
        )}
      </div>
    </div>
  ) as Node;
}

async function copyLine(line: string): Promise<void> {
  if (await copyText(line)) {
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  }
}

// ---------------------------------------------------------------------------
// Apply (PRD-82): preview the one-line edit, write it on confirm, re-measure
// ---------------------------------------------------------------------------
interface ApplyPreview {
  path: string;
  file: string;
  line: number;
  diff: { kind: "context" | "add"; text: string }[];
}

interface Applied {
  path: string;
  file: string;
  mode: RenderMode;
  before: number | null;
  after: number | null;
  measuring: boolean;
  note: string;
}

const preview = state<ApplyPreview | null>(null);
const applyError = state("");
const applied = state<Applied | null>(null);

async function startApply(row: SpeedRow): Promise<void> {
  applyError.value = "";
  const res = await postJson<ApplyPreview | { error: string }>("/api/speed/preview", {
    path: row.path,
  });
  if ("error" in res) applyError.value = res.error;
  else preview.value = { ...res, path: row.path };
}

function serverP75Since(pattern: string, since: number): number | null {
  const want = pattern.split("/").filter(Boolean);
  const times = traces.value
    .filter((t) => {
      if (t.kind !== "page" || t.startedAt < since) return false;
      const got = t.path.split("/").filter(Boolean);
      return want.length === got.length && want.every((s, i) => s.startsWith(":") || s === got[i]);
    })
    .map(
      (t) =>
        t.durationMs - t.spans.reduce((n, s) => (s.kind === "compile" ? n + s.durationMs : n), 0),
    )
    .sort((a, b) => a - b);
  if (times.length === 0) return null;
  return times[Math.max(0, Math.ceil(times.length * 0.75) - 1)] ?? null;
}

async function confirmApply(row: SpeedRow): Promise<void> {
  const mode = row.suggestion?.mode;
  if (mode === undefined) return;
  const res = await postJson<ApplyPreview | { error: string }>("/api/speed/apply", {
    path: row.path,
  });
  preview.value = null;
  if ("error" in res) {
    applyError.value = res.error;
    return;
  }
  const before = row.samples > 0 ? row.serverP75 : null;
  const measurable = !row.path.includes(":") && !row.path.includes("*");
  applied.value = {
    path: row.path,
    file: res.file,
    mode,
    before,
    after: null,
    measuring: measurable,
    note: measurable ? "" : "This page has params; open it once and its new time shows here.",
  };
  if (!measurable) return;
  // The file watcher reloads the page; the first request after it compiles.
  const since = Date.now();
  for (let i = 0; i < 6; i++) await fetch(row.path, { headers: { Accept: "text/html" } });
  await refresh();
  // The trace stream may land a moment after the responses do.
  await new Promise((r) => setTimeout(r, 300));
  applied.value = { ...applied.value, after: serverP75Since(row.path, since), measuring: false };
}

function AppliedCallout({ done }: { done: Applied }): Node {
  return (
    <section className="callout ok" style="flex-direction: column; align-items: stretch; gap: 10px">
      <span style="display: flex; gap: 10px; align-items: center">
        <CheckIcon />
        <span className="callout-title">{`Now ${done.mode}`}</span>
      </span>
      <span>{`Wrote the line into ${done.file}.`}</span>
      <div className="grid-2">
        <div className="stat">
          <div className="k">server p75 before</div>
          <div className="v">{done.before === null ? "–" : ms(done.before)}</div>
        </div>
        <div className="stat">
          <div className="k">after</div>
          <div className="v">
            {done.measuring ? "measuring…" : done.after === null ? "–" : ms(done.after)}
          </div>
        </div>
      </div>
      {done.note === "" ? null : ((<span style="font-size: 12px">{done.note}</span>) as Node)}
    </section>
  ) as Node;
}

function SuggestionCallout({ row }: { row: SpeedRow }): Node {
  const suggestion = row.suggestion;
  if (suggestion === null) return (<span />) as Node;
  return (
    <section className="callout sig">
      <span className="callout-title">{`Make it ${suggestion.mode}`}</span>
      <span>{suggestion.why}</span>
      {view(
        () => preview.value,
        (p) => {
          if (p === null || p.path !== row.path) {
            return [
              (<pre className="code">{suggestion.line}</pre>) as Node,
              (
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => void startApply(row)}
                >
                  Apply and re-measure
                </button>
              ) as Node,
              (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void copyLine(suggestion.line)}
                >
                  <CopyIcon />
                  {compute(() => (copied.value ? "Copied" : "Copy the line"))}
                </button>
              ) as Node,
            ];
          }
          return [
            (
              <span className="mono" style="font-size: 12px">
                {`${p.file}, line ${p.line}`}
              </span>
            ) as Node,
            (
              <pre className="code diff" aria-label="The change">
                {p.diff.map(
                  (d) =>
                    (
                      <span
                        className={`diff-${d.kind}`}
                      >{`${d.kind === "add" ? "+ " : "  "}${d.text}`}</span>
                    ) as Node,
                )}
              </pre>
            ) as Node,
            (
              <div className="call-bar">
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => void confirmApply(row)}
                >
                  Write it
                </button>
                <button type="button" className="btn" onClick={() => (preview.value = null)}>
                  Cancel
                </button>
              </div>
            ) as Node,
          ];
        },
      )}
      <Show when={compute(() => applyError.value !== "")}>
        <span style="font-size: 12px">{applyError}</span>
      </Show>
    </section>
  ) as Node;
}

function PageDetail({ row }: { row: SpeedRow }): Node {
  const reasons = [{ where: row.at ?? row.file.split("/").pop() ?? row.file, what: row.reason }];
  for (const read of row.frozen ?? []) {
    reasons.push({
      where: read.at,
      what: `${read.what} is frozen at build. Declare renderMode = "ssr" for a per-request value.`,
    });
  }
  if (row.suggestion) reasons.push({ where: "analysis", what: row.suggestion.why });
  return (
    <aside className="aside" aria-label="Page detail">
      <div style="display: flex; flex-direction: column; gap: 4px">
        <span className="eyebrow">Page</span>
        <span className="mono" style="font-size: 20px; overflow-wrap: anywhere">
          {row.path}
        </span>
        <span className="mono muted" style="font-size: 12px">
          {row.file}
        </span>
      </div>

      <section className="section">
        <span className="eyebrow">{`Why it renders as ${row.label ?? row.renderMode}`}</span>
        {reasons.map(
          (r) =>
            (
              <div className="reason">
                <span className="where">{r.where}</span>
                <span>{r.what}</span>
              </div>
            ) as Node,
        )}
      </section>

      <section className="section">
        <span className="eyebrow">Where the server time goes</span>
        <Breakdown row={row} />
      </section>

      {view(
        () => applied.value,
        (done) => {
          if (done !== null && done.path === row.path)
            return (<AppliedCallout done={done} />) as Node;
          if (row.suggestion !== null) return (<SuggestionCallout row={row} />) as Node;
          if (row.source === "auto" || row.source === "resolving") {
            return (
              <section className="callout ok">
                <CheckIcon />
                <span>Fast picks this page's mode. Export renderMode to choose it yourself.</span>
              </section>
            ) as Node;
          }
          return (
            <section className="callout ok">
              <CheckIcon />
              <span>No faster mode is safe for this page.</span>
            </section>
          ) as Node;
        },
      )}
    </aside>
  ) as Node;
}

export function SpeedView(): Node {
  return (
    <div className="layout">
      <main className="content" aria-label="Speed">
        <div className="head">
          <div className="head-text">
            <h1 className="title">How fast each page is, and why</h1>
            <p className="subtitle">
              Dev server timings from the requests Studio has seen, compile time excluded. A
              production build is faster; the comparison between pages still holds.
            </p>
          </div>
          <span className="mono muted" style="font-size: 12px">
            {compute(() =>
              loadedAt.value === 0 ? "" : `updated ${ago(loadedAt.value, tick.value)}`,
            )}
          </span>
        </div>

        <div className="stats-4">
          {compute(() =>
            headline().map(
              (h) =>
                (
                  <div className="card stat-card">
                    <span className="k">{h.label}</span>
                    <span className="v">{h.value}</span>
                    <span className="foot">{h.foot}</span>
                  </div>
                ) as Node,
            ),
          )}
        </div>

        <section className="card modes" aria-label="Render modes">
          {MODES.map(
            (m) =>
              (
                <div className="mode">
                  <span style="display: flex; align-items: center; gap: 8px">
                    <span className={`chip ${m.tone}`} style="font-size: 12px; padding: 2px 8px">
                      {m.id}
                    </span>
                    <span className="muted" style="font-size: 12px">
                      {compute(() => {
                        const n = report.value?.modes[m.id] ?? 0;
                        return `${n} ${n === 1 ? "page" : "pages"}`;
                      })}
                    </span>
                  </span>
                  <span className="desc">{m.desc}</span>
                  <span className="split">
                    <span className="fill-ok" style={`width: ${m.build}%`} />
                    <span className="fill-srv" style={`width: ${100 - m.build}%`} />
                  </span>
                  <span className="when">{m.when}</span>
                </div>
              ) as Node,
          )}
        </section>

        <Show
          when={compute(() => rows.value.length > 0)}
          fallback={
            <div className="empty">
              <strong>
                {compute(() => (report.value === null ? "Reading pages…" : "No pages found"))}
              </strong>
              Pages under routes/ show here with their render mode.
            </div>
          }
        >
          <PageTable />
        </Show>
      </main>
      {view(
        () => current.value,
        (row) => (row === null ? null : ((<PageDetail row={row} />) as Node)),
      )}
    </div>
  ) as Node;
}
