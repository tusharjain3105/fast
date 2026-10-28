// Flows (PRD-151): each flow drawn from its definition, with the live runs in each
// state. Offered only when the app has flows.

import { compute, For, Show, state } from "@fast/core";

import {
  type FlowGraphJson,
  type GraphArc,
  type GraphBox,
  type GraphLayout,
  layoutFlowGraph,
} from "./flow-graph";
import { activeView, ago, getJson, postJson, view, viewHref } from "./shared";

interface FlowOverview {
  name: string;
  graph: FlowGraphJson | null;
  counts: Record<string, number>;
  live: number;
}

const POLL_MS = 3000;

const overview = state<FlowOverview[] | null>(null);
const pickedFlow = state<string | null>(null);
const pickedState = state<string | null>(null);

interface RunSummary {
  id: string;
  flow: string;
  key: string;
  state: string;
  version: string;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
}

type TimelineEntry =
  | {
      kind: "event";
      at: number;
      eventId: string;
      name: string;
      input: unknown;
      actor: string | null;
      sender: string;
      applied: boolean;
      from: string | null;
      to: string;
      errors: Record<string, string> | null;
    }
  | {
      kind: "effect";
      at: number;
      id: string;
      name: string;
      args: unknown;
      key: string;
      status: string;
      attempts: number;
      nextAt: number;
      lastError: string | null;
    };

interface TimelineTimer {
  id: string;
  dueAt: number;
  target: { state: string } | { effect: string };
  status: "pending" | "fired" | "failed";
  attempts: number;
  lastError: string | null;
}

interface RunTimeline {
  run: RunSummary & { data: unknown; rev: number; idleAt: number | null };
  entries: readonly TimelineEntry[];
  timers: readonly TimelineTimer[];
  accepts: readonly string[];
}

interface ActionResult {
  applied: boolean;
  state: string | null;
  reason?: string;
  message?: string;
  effects?: string[];
  timers?: number;
  error?: string;
}

const runQuery = state("");
const runs = state<RunSummary[] | null>(null);
const pickedRun = state<string | null>(null);
const timeline = state<RunTimeline | null>(null);
const actionNote = state<{ ok: boolean; text: string } | null>(null);
const sendEvent = state("");
const sendInput = state("");
const advanceBy = state("10m");

// A poll that brings nothing new must not rebuild what it feeds: a rebuild would take
// the focus from an input mid-typing.
function setIfChanged<T>(signal: { value: T }, next: T): void {
  if (JSON.stringify(signal.value) !== JSON.stringify(next)) signal.value = next;
}

async function loadOverview(): Promise<void> {
  try {
    setIfChanged(overview, (await getJson<{ flows: FlowOverview[] }>("/api/flows")).flows);
  } catch {
    // The runner restarted or the panel went away; the next poll tries again.
  }
}

// The search text the run list last loaded, so a pause in typing that changed nothing asks nothing.
let lastSearch = "";

async function loadRuns(): Promise<void> {
  const params = new URLSearchParams();
  const text = runQuery.value.trim();
  lastSearch = text;
  // A search looks through every flow and state; without one, the graph's pick filters.
  if (text !== "") params.set("q", text);
  else {
    const flow = currentFlow.value?.name;
    if (flow !== undefined) params.set("flow", flow);
    if (pickedState.value !== null) params.set("state", pickedState.value);
  }
  try {
    setIfChanged(runs, await getJson<RunSummary[]>(`/api/flows/runs?${params.toString()}`));
  } catch {
    setIfChanged(runs, []);
  }
}

async function loadTimeline(): Promise<void> {
  const id = pickedRun.value;
  if (id === null) {
    timeline.value = null;
    return;
  }
  try {
    const next = await getJson<RunTimeline>(`/api/flows/runs/${encodeURIComponent(id)}`);
    if (pickedRun.value === id) setIfChanged(timeline, next);
  } catch {
    timeline.value = null;
  }
}

function refresh(): void {
  void loadOverview();
  void loadRuns();
  void loadTimeline();
}

setInterval(() => {
  // A background tab polls nothing; the next visible tick catches up.
  if (activeView.value === "flows" && !document.hidden) refresh();
}, POLL_MS);

/** Opens a run in the Flows view: the Mail panel links each message to its run. */
export function openRun(id: string): void {
  runQuery.value = id;
  pickRun(id);
  location.hash = viewHref("flows");
}

function pickRun(id: string): void {
  pickedRun.value = id;
  actionNote.value = null;
  sendEvent.value = "";
  sendInput.value = "";
  void loadTimeline();
}

async function act(
  action: string,
  body: unknown,
  done: (r: ActionResult) => string,
): Promise<void> {
  const id = pickedRun.value;
  if (id === null) return;
  const result = await postJson<ActionResult>(
    `/api/flows/runs/${encodeURIComponent(id)}/${action}`,
    body,
  );
  actionNote.value =
    result.error !== undefined
      ? { ok: false, text: result.error }
      : result.applied
        ? { ok: true, text: done(result) }
        : { ok: false, text: result.message ?? `Not applied: ${result.reason ?? "refused"}` };
  refresh();
}

function sendCurrent(): void {
  const raw = sendInput.value.trim();
  let input: unknown;
  if (raw !== "") {
    try {
      input = JSON.parse(raw) as unknown;
    } catch {
      actionNote.value = { ok: false, text: "The input is not JSON." };
      return;
    }
  }
  const event = sendEvent.value || (timeline.value?.accepts[0] ?? "");
  void act("send", { event, input }, (r) => `Sent ${event}: the run is in ${r.state ?? "?"}.`);
}

const currentFlow = compute((): FlowOverview | null => {
  const flows = overview.value ?? [];
  return flows.find((f) => f.name === pickedFlow.value) ?? flows[0] ?? null;
});

// ---------------------------------------------------------------------------
// The graph, drawn as SVG: a layout is geometry, so it is built imperatively.
// ---------------------------------------------------------------------------
const SVG_NS = "http://www.w3.org/2000/svg";

function svg(tag: string, attrs: Record<string, string | number>, children: Node[] = []): Element {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  for (const child of children) el.appendChild(child);
  return el;
}

function svgText(x: number, y: number, text: string, className: string): Element {
  const el = svg("text", { x, y, class: className });
  el.textContent = text;
  return el;
}

const LINE_CHARS = 28;

function clip(text: string): string {
  return text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS - 1)}…` : text;
}

function drawBox(box: GraphBox, selected: boolean, pick: (name: string) => void): Element {
  const kind = box.builtIn ? " built-in" : box.final ? " final" : "";
  const group = svg("g", {
    class: `fg-state${kind}${selected ? " selected" : ""}`,
    role: "button",
    tabindex: 0,
    "aria-label": `${box.name}, ${box.count} live run${box.count === 1 ? "" : "s"}`,
    "aria-pressed": selected ? "true" : "false",
    "data-state": box.name,
  });
  group.appendChild(svg("rect", { x: box.x, y: box.y, width: box.w, height: box.h, rx: 12 }));
  if (box.final) {
    group.appendChild(
      svg("rect", {
        x: box.x + 4,
        y: box.y + 4,
        width: box.w - 8,
        height: box.h - 8,
        rx: 9,
        class: "fg-inner",
      }),
    );
  }
  group.appendChild(svgText(box.x + 14, box.y + 22, clip(box.name), "fg-name"));
  const countText = String(box.count);
  const pillW = 14 + countText.length * 7;
  group.appendChild(
    svg("rect", {
      x: box.x + box.w - pillW - 10,
      y: box.y + 9,
      width: pillW,
      height: 18,
      rx: 9,
      class: box.count > 0 ? "fg-count live" : "fg-count",
    }),
  );
  group.appendChild(
    svgText(box.x + box.w - 10 - pillW / 2, box.y + 22, countText, "fg-count-text"),
  );
  box.lines.forEach((line, i) => {
    group.appendChild(svgText(box.x + 14, box.y + 46 + i * 18, clip(line), "fg-line"));
  });
  if (box.initial) {
    // The way in: a dot and a stub arrow into the initial state's left edge.
    const midY = box.y + box.h / 2;
    group.appendChild(svg("circle", { cx: box.x - 30, cy: midY, r: 5, class: "fg-start" }));
    group.appendChild(
      svg("path", {
        d: `M ${box.x - 25} ${midY} L ${box.x - 3} ${midY}`,
        class: "fg-arc",
        "marker-end": "url(#fg-arrow)",
      }),
    );
  }
  group.addEventListener("click", () => pick(box.name));
  group.addEventListener("keydown", (e) => {
    const key = (e as KeyboardEvent).key;
    if (key === "Enter" || key === " ") {
      e.preventDefault();
      pick(box.name);
    }
  });
  return group;
}

function drawArc(arc: GraphArc): Element[] {
  return [
    svg("path", {
      d: arc.d,
      class: arc.dashed ? "fg-arc timer" : "fg-arc",
      "marker-end": "url(#fg-arrow)",
    }),
    svgText(arc.labelX, arc.labelY, arc.label, arc.dashed ? "fg-label timer" : "fg-label"),
  ];
}

function drawGraph(layout: GraphLayout, selected: string | null): Node {
  const arrow = svg(
    "marker",
    {
      id: "fg-arrow",
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: "auto-start-reverse",
    },
    [svg("path", { d: "M 0 0 L 10 5 L 0 10 z", class: "fg-arrowhead" })],
  );
  const pick = (name: string): void => {
    pickedState.value = pickedState.value === name ? null : name;
    runQuery.value = "";
    void loadRuns();
  };
  // A little room on the left for the initial state's way in.
  const shift = 30;
  return svg(
    "svg",
    {
      width: layout.width + shift,
      height: layout.height,
      viewBox: `${-shift} 0 ${layout.width + shift} ${layout.height}`,
      role: "group",
      "aria-label": "Flow graph",
      class: "fg",
    },
    [
      svg("defs", {}, [arrow]),
      ...layout.arcs.flatMap(drawArc),
      ...layout.boxes.map((box) => drawBox(box, box.name === selected, pick)),
    ],
  ) as unknown as Node;
}

function FlowGraph({ flow }: { flow: FlowOverview }): Node {
  if (flow.graph === null) {
    return (
      <div className="empty">
        <strong>No definition loaded</strong>
        The store has runs of this flow, but no flow file defines it now.
      </div>
    ) as Node;
  }
  const graph = flow.graph;
  return (
    <div className="section">
      <div className="graph-wrap fg-wrap">
        {view(
          () => [overview.value, pickedState.value] as const,
          ([flows, selected]) => {
            const fresh = (flows ?? []).find((f) => f.name === flow.name) ?? flow;
            return drawGraph(layoutFlowGraph(graph, fresh.counts), selected);
          },
        )}
      </div>
      <div className="legend">
        <span>
          <span className="swatch fg-swatch-event" /> event
        </span>
        <span>
          <span className="swatch fg-swatch-timer" /> timer (dashed)
        </span>
        <span className="muted">
          Moves a handler decides are written in the state. Click a state for its runs.
        </span>
      </div>
      {graph.events.length === 0
        ? null
        : ((
            <div className="legend-chips">
              <span className="eyebrow">Any state</span>
              {layoutFlowGraph(graph, {}).anyState.map(
                (line) => (<span className="chip">{line}</span>) as Node,
              )}
            </div>
          ) as Node)}
    </div>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Runs: search and list
// ---------------------------------------------------------------------------
const STATE_TONE: Record<string, string> = { cancelled: "tone-warn", expired: "tone-plain" };

function stateTone(run: { state: string; endedAt: number | null }): string {
  return STATE_TONE[run.state] ?? (run.endedAt === null ? "tone-srv" : "tone-ok");
}

function RunList(): Node {
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  // One request once typing pauses, and none when the text did not change.
  function onSearch(): void {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (Object.is(runQuery.value.trim(), lastSearch)) return;
      void loadRuns();
    }, 300);
  }
  return (
    <div className="section">
      <span className="eyebrow">Runs</span>
      <label className="search">
        <span className="sr-only">Search runs</span>
        <input
          type="search"
          placeholder="Run id, user, key or data"
          bind:value={runQuery}
          onInput={onSearch}
        />
      </label>
      <p className="rail-note">
        {compute(() => {
          if (runQuery.value.trim() !== "") return "Matching runs in every flow.";
          const st = pickedState.value;
          const flow = currentFlow.value?.name ?? "";
          return st === null ? `Latest runs of ${flow}.` : `Runs of ${flow} in ${st}.`;
        })}
      </p>
      <div className="rail-list" aria-label="Runs">
        <For each={compute(() => runs.value ?? [])}>
          {(r: RunSummary) =>
            (
              <button
                type="button"
                key={`${r.id}:${r.updatedAt}`}
                className="list-item run-item"
                aria-pressed={compute(() => Boolean(pickedRun.value === r.id))}
                onClick={() => pickRun(r.id)}
              >
                <span className="trunc">{r.key}</span>
                <span className={`chip ${stateTone(r)}`}>{r.state}</span>
                <span className="meta trunc">{`${r.id.slice(0, 12)}… · ${ago(r.updatedAt)}`}</span>
              </button>
            ) as Node
          }
        </For>
        <Show when={compute(() => runs.value !== null && runs.value.length === 0)}>
          <p className="rail-note">No runs match.</p>
        </Show>
      </div>
    </div>
  ) as Node;
}

// ---------------------------------------------------------------------------
// A run's timeline and its actions
// ---------------------------------------------------------------------------
function clockTime(epoch: number): string {
  return new Date(epoch).toLocaleTimeString([], { hour12: false });
}

function until(epoch: number): string {
  const seconds = Math.round((epoch - Date.now()) / 1000);
  if (seconds <= 0) return "due now";
  if (seconds < 60) return `in ${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 6) / 10;
  return hours < 48 ? `in ${hours} h` : `in ${Math.round(hours / 24)} d`;
}

function json(value: unknown): string {
  return value === null || value === undefined ? "" : JSON.stringify(value);
}

const EVENT_LABEL: Record<string, string> = {
  $start: "started",
  $timer: "timer fired",
  $idle: "idle, expired",
  $upgrade: "upgraded",
  $cancel: "cancelled",
  $retry: "effect retried",
  $advance: "clock advanced",
};

function byWhom(entry: { actor: string | null; sender: string }): string {
  return entry.actor ?? entry.sender;
}

function EventRow({ entry }: { entry: Extract<TimelineEntry, { kind: "event" }> }): Node {
  const moved = entry.from !== null && entry.from !== entry.to;
  const input = json(entry.input);
  return (
    <li className="tl-row">
      <span className="tl-time mono">{clockTime(entry.at)}</span>
      <span className={`tl-dot ${entry.applied ? "ev" : "refused"}`} aria-hidden="true" />
      <div className="tl-body">
        <div className="tl-line">
          <span className="mono tl-name">{EVENT_LABEL[entry.name] ?? entry.name}</span>
          {moved
            ? ((
                <span className="chip tone-srv">{`${entry.from ?? ""} -> ${entry.to}`}</span>
              ) as Node)
            : entry.from === null
              ? ((<span className="chip tone-srv">{entry.to}</span>) as Node)
              : null}
          <span className="muted tl-who">{`by ${byWhom(entry)}`}</span>
        </div>
        {input === "" ? null : ((<code className="tl-input mono">{input}</code>) as Node)}
        {entry.errors === null
          ? null
          : ((
              <span className="tl-error">
                {Object.entries(entry.errors)
                  .map(([field, text]) => `${field}: ${text}`)
                  .join("; ")}
              </span>
            ) as Node)}
      </div>
    </li>
  ) as Node;
}

const EFFECT_TONE: Record<string, string> = {
  done: "tone-ok",
  failed: "tone-err",
  queued: "tone-warn",
};

function EffectRow({ entry }: { entry: Extract<TimelineEntry, { kind: "effect" }> }): Node {
  const retrying = entry.status === "queued" && entry.lastError !== null;
  const canRetry = entry.status === "failed" || retrying;
  const status = retrying ? "retrying" : entry.status;
  const tries = `${entry.attempts} ${entry.attempts === 1 ? "try" : "tries"}`;
  return (
    <li className="tl-row">
      <span className="tl-time mono">{clockTime(entry.at)}</span>
      <span className={`tl-dot fx ${entry.status}`} aria-hidden="true" />
      <div className="tl-body">
        <div className="tl-line">
          <span className="mono tl-name">{`effect ${entry.name}()`}</span>
          <span className={`chip ${EFFECT_TONE[entry.status] ?? "tone-plain"}`}>{status}</span>
          <span className="muted tl-who">{tries}</span>
          {canRetry
            ? ((
                <button
                  type="button"
                  className="link-btn"
                  onClick={() =>
                    void act("retry", { effect: entry.id }, () => `Retrying ${entry.name}.`)
                  }
                >
                  {`Retry ${entry.name}`}
                </button>
              ) as Node)
            : null}
        </div>
        {json(entry.args) === ""
          ? null
          : ((<code className="tl-input mono">{json(entry.args)}</code>) as Node)}
        {entry.lastError === null
          ? null
          : ((<span className="tl-error">{`last error: ${entry.lastError}`}</span>) as Node)}
      </div>
    </li>
  ) as Node;
}

function timerTarget(timer: TimelineTimer): string {
  return "state" in timer.target ? `-> ${timer.target.state}` : `${timer.target.effect}()`;
}

function RunActions({
  run,
  accepts,
}: {
  run: RunTimeline["run"];
  accepts: readonly string[];
}): Node {
  const live = run.endedAt === null;
  // A select bound to a value none of its options has shows blank.
  if (accepts.length > 0 && !accepts.includes(sendEvent.value)) sendEvent.value = accepts[0] ?? "";
  return (
    <div className="card-body tl-actions">
      <div className="call-bar">
        <button
          type="button"
          className="btn"
          disabled={!live}
          onClick={() =>
            void act(
              "cancel",
              {},
              () => "Cancelled: timers stopped, queued effects left to finish.",
            )
          }
        >
          Cancel run
        </button>
        <label className="advance">
          <span className="sr-only">Advance by</span>
          <input className="input mono" bind:value={advanceBy} aria-label="Advance by" />
        </label>
        <button
          type="button"
          className="btn"
          disabled={!live}
          title="Dev only: moves this run's pending timers earlier and lets the runner fire them"
          onClick={() =>
            void act(
              "advance",
              { by: advanceBy.value },
              (r) => `Advanced ${advanceBy.value}: ${r.timers ?? 0} timer(s) moved.`,
            )
          }
        >
          Advance clock
        </button>
      </div>
      {accepts.length === 0
        ? null
        : ((
            <div className="call-bar">
              <label className="field-inline">
                <span className="sr-only">Event</span>
                <select className="select mono" bind:value={sendEvent} aria-label="Event">
                  {accepts.map((name) => (<option value={name}>{name}</option>) as Node)}
                </select>
              </label>
              <label className="send-input">
                <span className="sr-only">Input JSON</span>
                <input
                  className="input mono"
                  placeholder='Input JSON, such as {"code": "123456"}'
                  bind:value={sendInput}
                  aria-label="Input JSON"
                />
              </label>
              <button type="button" className="btn btn-primary" onClick={sendCurrent}>
                Send event
              </button>
            </div>
          ) as Node)}
      <Show when={compute(() => actionNote.value !== null)}>
        <span
          className={compute(
            () => `toast ${actionNote.value?.ok === false ? "ink-err" : "ink-ok"}`,
          )}
          role="status"
        >
          {compute(() => actionNote.value?.text ?? "")}
        </span>
      </Show>
    </div>
  ) as Node;
}

function RunPanel({ data }: { data: RunTimeline }): Node {
  const run = data.run;
  const pending = data.timers.filter((t) => t.status === "pending");
  const other = data.timers.filter((t) => t.status !== "pending");
  return (
    <section className="card" aria-label="Run">
      <div className="card-head">
        <div className="tl-title">
          <span className="label mono">{run.id}</span>
          <span className={`chip ${stateTone(run)}`}>{run.state}</span>
          <span className="muted">
            {run.endedAt === null ? "live" : `ended ${ago(run.endedAt)}`}
          </span>
        </div>
        <span className="muted mono tl-key">{`${run.flow} · key ${run.key}`}</span>
      </div>
      <RunActions run={run} accepts={data.accepts} />
      <div className="card-body tl-wrap">
        <span className="eyebrow">Timeline</span>
        <ol className="tl" aria-label="Timeline">
          {data.entries.map((entry) =>
            entry.kind === "event"
              ? ((<EventRow entry={entry} />) as Node)
              : ((<EffectRow entry={entry} />) as Node),
          )}
        </ol>
        <span className="eyebrow">Pending timers</span>
        {pending.length === 0
          ? ((<p className="prose">None.</p>) as Node)
          : ((
              <ul className="tl-timers" aria-label="Pending timers">
                {pending.map(
                  (timer) =>
                    (
                      <li className="line-item">
                        <span>{timerTarget(timer)}</span>
                        <span>{`${until(timer.dueAt)} · ${clockTime(timer.dueAt)}`}</span>
                      </li>
                    ) as Node,
                )}
              </ul>
            ) as Node)}
        {other.length === 0
          ? null
          : ((
              <ul className="tl-timers">
                {other.map(
                  (timer) =>
                    (
                      <li className="line-item">
                        <span>{`${timerTarget(timer)} (${timer.status})`}</span>
                        <span>{timer.lastError ?? clockTime(timer.dueAt)}</span>
                      </li>
                    ) as Node,
                )}
              </ul>
            ) as Node)}
      </div>
    </section>
  ) as Node;
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
function FlowList(): Node {
  return (
    <aside className="rail" aria-label="Flows">
      <span className="eyebrow">Flows</span>
      <div className="rail-list">
        <For each={compute(() => overview.value ?? [])}>
          {(f: FlowOverview) =>
            (
              <button
                type="button"
                key={f.name}
                className="list-item flow-item"
                aria-pressed={compute(() => Boolean(currentFlow.value?.name === f.name))}
                onClick={() => {
                  pickedFlow.value = f.name;
                  pickedState.value = null;
                  void loadRuns();
                }}
              >
                <span className="trunc">{f.name}</span>
                <span className="meta">
                  {compute(() => {
                    const live =
                      (overview.value ?? []).find((o) => o.name === f.name)?.live ?? f.live;
                    return `${live} live`;
                  })}
                </span>
              </button>
            ) as Node
          }
        </For>
      </div>
      <RunList />
    </aside>
  ) as Node;
}

export function FlowsView(): Node {
  refresh();
  return (
    <div className="layout">
      <FlowList />
      <main className="content" aria-label="Flows">
        {view(
          () => currentFlow.value?.name ?? null,
          (name) => {
            const flow = currentFlow.value;
            if (name === null || flow === null) {
              return (
                <div className="empty">
                  <strong>
                    {compute(() => (overview.value === null ? "Loading flows…" : "No flows"))}
                  </strong>
                  Flow files under flows/ show here once the dev server loads them.
                </div>
              ) as Node;
            }
            return [
              (
                <div className="head">
                  <div className="head-text">
                    <h1 className="title mono">{name}</h1>
                    <p className="subtitle">
                      {compute(() => {
                        const live = (overview.value ?? []).find((o) => o.name === name)?.live ?? 0;
                        return `${live} live run${live === 1 ? "" : "s"}, drawn from the definition`;
                      })}
                    </p>
                  </div>
                </div>
              ) as Node,
              (<FlowGraph flow={flow} />) as Node,
            ];
          },
        )}
        {view(
          () => timeline.value,
          (data) =>
            data === null
              ? ((
                  <div className="empty">
                    <strong>No run open</strong>
                    Pick a run on the left, or click a state to list the runs in it.
                  </div>
                ) as Node)
              : ((<RunPanel data={data} />) as Node),
        )}
      </main>
    </div>
  ) as Node;
}
