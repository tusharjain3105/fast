// Requests (PRD-81 task 3): every request the app answered, and the server half
// of its X-ray: a waterfall of its spans, its route, context and response.

import { compute, For, Show, state } from "@fast/core";

import { Exchange, loadDetails } from "./exchange";
import { AlertIcon, ArrowRightIcon } from "./icons";
import {
  bytes,
  copyText,
  curlFor,
  ms,
  selectedTraceId,
  statusPillTone,
  statusTone,
  type Trace,
  traceLabel,
  traces,
  routesDir,
  view,
  viewHref,
} from "./shared";
import { ticks, waterfall, type WaterfallRow } from "./waterfall";

type Filter = "all" | "page" | "api" | "rpc" | "errors";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "page", label: "Pages" },
  { id: "api", label: "API" },
  { id: "rpc", label: "RPC" },
  { id: "errors", label: "Errors" },
];

const filter = state<Filter>("all");
const copied = state(false);

const newestFirst = compute(() => traces.value.slice().reverse());

const visible = compute(() =>
  newestFirst.value.filter((t) => {
    if (filter.value === "errors") return t.status >= 400;
    if (filter.value === "all") return true;
    return t.kind === filter.value;
  }),
);

const selected = compute((): Trace | null => {
  const id = selectedTraceId.value;
  const list = newestFirst.value;
  return list.find((t) => t.id === id) ?? list[0] ?? null;
});

// ---------------------------------------------------------------------------
// Header actions, shown in the top bar while this view is open
// ---------------------------------------------------------------------------
async function replay(): Promise<void> {
  const trace = selected.value;
  if (trace === null || trace.method !== "GET") return;
  const res = await fetch(trace.path, { headers: { Accept: "text/html" } });
  const id = res.headers.get("X-Fast-Trace");
  if (id !== null) selectedTraceId.value = id;
}

async function copyCurl(): Promise<void> {
  const trace = selected.value;
  if (trace === null) return;
  // The real request when it is still kept: its full URL, headers and body.
  const details = await loadDetails(trace.id);
  const url = details?.request.url ?? `${location.origin}${trace.path}`;
  const headers = Object.fromEntries(
    (details?.request.headers ?? []).filter(
      ([name]) => !/^(host|content-length|connection)$/i.test(name),
    ),
  );
  const body = details?.request.body?.text ?? undefined;
  if (await copyText(curlFor(trace.method, url, headers, body))) {
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  }
}

export function RequestsActions(): Node {
  return (
    <div className="call-bar">
      <button
        type="button"
        className="btn"
        disabled={compute(() => selected.value?.method !== "GET")}
        title="Send the same GET again and open its trace"
        onClick={() => void replay()}
      >
        Replay request
      </button>
      <button type="button" className="btn" onClick={() => void copyCurl()}>
        {compute(() => (copied.value ? "Copied" : "Copy as curl"))}
      </button>
    </div>
  ) as Node;
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
function RequestList(): Node {
  return (
    <aside className="rail" aria-label="Requests">
      <span className="eyebrow">Requests, newest first</span>
      <div className="seg compact" role="group" aria-label="Filter requests">
        <For each={FILTERS}>
          {(f: { id: Filter; label: string }) =>
            (
              <button
                type="button"
                aria-pressed={compute(() => Boolean(filter.value === f.id))}
                onClick={() => (filter.value = f.id)}
              >
                {f.label}
              </button>
            ) as Node
          }
        </For>
      </div>
      <div className="rail-list">
        <For each={visible}>
          {(t: Trace) =>
            (
              <button
                type="button"
                key={t.id}
                className="list-item req-item"
                aria-pressed={compute(() => Boolean(selected.value?.id === t.id))}
                onClick={() => (selectedTraceId.value = t.id)}
              >
                <span className={statusTone(t.status)}>{String(t.status)}</span>
                <span className="trunc">{traceLabel(t)}</span>
                <span className="meta">{ms(t.durationMs)}</span>
              </button>
            ) as Node
          }
        </For>
        <Show when={compute(() => visible.value.length === 0)}>
          <p className="rail-note">
            {compute(() =>
              traces.value.length === 0
                ? "Nothing yet. Open your app and its requests appear here as they happen."
                : "No requests match this filter.",
            )}
          </p>
        </Show>
      </div>
    </aside>
  ) as Node;
}

function subtitleFor(trace: Trace): string {
  if (trace.kind === "page")
    return "From the first byte on the server to the HTML it sent, in one waterfall.";
  if (trace.kind === "rpc")
    return "A server function call, through its middleware to the value it returned.";
  if (trace.kind === "api") return "A route handler, through its middleware to the response.";
  return "Everything the server did to answer this request.";
}

function Waterfall({ trace }: { trace: Trace }): Node {
  const rows = waterfall(trace, routesDir);
  const boundary =
    trace.kind === "page" && typeof trace.attrs.htmlBytes === "number"
      ? `HTML, ${bytes(trace.attrs.htmlBytes)}, and ${bytes(Number(trace.attrs.hydrationStateBytes ?? 0))} of hydration state sent to the browser.`
      : null;
  return (
    <div className="card" style="overflow: hidden">
      <div className="wf-axis">
        <span>span</span>
        <div className="ticks">
          <For each={ticks(trace)}>{(t: string) => (<span>{t}</span>) as Node}</For>
        </div>
      </div>
      <div className="wf-band tone-srv">Server · Bun</div>
      <For each={rows}>
        {(r: WaterfallRow) =>
          (
            <div className="wf-row" key={r.key}>
              <span
                className="wf-name"
                style={`padding-left: ${14 + Number.parseInt(r.indent, 10)}px`}
                title={r.name}
              >
                {r.name}
              </span>
              <div className="wf-track">
                <span className={`wf-bar ${r.fill}`} style={r.barStyle} />
                <span className="wf-note" style={r.noteStyle}>
                  {r.note}
                </span>
              </div>
            </div>
          ) as Node
        }
      </For>
      {rows.length === 0
        ? ((
            <div className="wf-row">
              <span className="wf-name" style="padding-left: 14px">
                {traceLabel(trace)}
              </span>
              <div className="wf-track">
                <span className="wf-bar fill-srv" style="left: 0%; width: 100%" />
              </div>
            </div>
          ) as Node)
        : null}
      {boundary === null
        ? null
        : ((
            <div className="wf-boundary">
              <ArrowRightIcon />
              <span style="font-weight: 600">Boundary</span>
              <span className="muted">{boundary}</span>
            </div>
          ) as Node)}
    </div>
  ) as Node;
}

function Detail({ trace }: { trace: Trace }): Node {
  const middleware = trace.spans.filter((s) => s.kind === "middleware");
  const answered = trace.spans.some((s) => ["handler", "rpc", "render", "load"].includes(s.kind));
  const sql = trace.spans.filter((s) => s.kind === "sql");
  const fn = typeof trace.attrs.fn === "string" ? trace.attrs.fn : null;
  const routeFile =
    (typeof trace.attrs.file === "string" ? trace.attrs.file : null) ??
    (fn === null ? null : fn.slice(0, fn.lastIndexOf("#"))) ??
    trace.spans.find((s) => s.kind === "handler")?.name.replace(/^[A-Z]+ /, "") ??
    null;
  return (
    <aside className="aside" aria-label="Request context">
      <section className="section">
        <span className="eyebrow">Route</span>
        <div className="kv">
          <span>kind</span>
          <span>{trace.kind}</span>
          {routeFile === null
            ? null
            : ([(<span>file</span>) as Node, (<span>{routeFile}</span>) as Node] as Node[])}
          {fn === null
            ? null
            : ([
                (<span>function</span>) as Node,
                (<span>{fn.slice(fn.lastIndexOf("#") + 1)}</span>) as Node,
              ] as Node[])}
          {typeof trace.attrs.layout === "boolean"
            ? ([
                (<span>layout</span>) as Node,
                (<span>{trace.attrs.layout ? "_layout.tsx" : "none"}</span>) as Node,
              ] as Node[])
            : null}
          {typeof trace.attrs.renderMode === "string"
            ? ([
                (<span>render mode</span>) as Node,
                (
                  <a href={viewHref("speed")}>
                    {`${trace.attrs.renderMode}${trace.attrs.renderModeDeclared === false ? " (default)" : ""}`}
                  </a>
                ) as Node,
              ] as Node[])
            : null}
        </div>
      </section>

      <section className="section">
        <span className="eyebrow">Server context</span>
        <div className="kv">
          <span>cookies</span>
          <span>{typeof trace.attrs.cookies === "string" ? trace.attrs.cookies : "none sent"}</span>
          <span>middleware</span>
          <span>
            {middleware.length === 0
              ? "none ran"
              : `${middleware.length} ran${middleware.length > 0 && !answered && trace.status !== 404 ? ", one answered" : ""}`}
          </span>
        </div>
        {middleware.length === 0
          ? null
          : ((
              <div style="display: flex; flex-direction: column; gap: 6px">
                {middleware.map(
                  (m) =>
                    (
                      <div className="line-item">
                        <span>{m.name}</span>
                        <span>{ms(m.durationMs)}</span>
                      </div>
                    ) as Node,
                )}
              </div>
            ) as Node)}
      </section>

      <section className="section">
        <span className="eyebrow">Response</span>
        <div className="grid-2">
          <div className="stat">
            <div className="k">status</div>
            <div className="v">{String(trace.status)}</div>
          </div>
          <div className="stat">
            <div className="k">server time</div>
            <div className="v">{ms(trace.durationMs)}</div>
          </div>
          {typeof trace.attrs.htmlBytes === "number"
            ? ([
                (
                  <div className="stat">
                    <div className="k">HTML</div>
                    <div className="v">{bytes(trace.attrs.htmlBytes)}</div>
                  </div>
                ) as Node,
                (
                  <div className="stat">
                    <div className="k">hydration state</div>
                    <div className="v">{bytes(Number(trace.attrs.hydrationStateBytes ?? 0))}</div>
                  </div>
                ) as Node,
              ] as Node[])
            : null}
        </div>
      </section>

      <section className="section">
        <span className="eyebrow">Queries</span>
        {sql.length === 0
          ? ((<p className="prose">No SQL ran for this request.</p>) as Node)
          : ((
              <div style="display: flex; flex-direction: column; gap: 6px">
                {sql.map(
                  (s) =>
                    (
                      <div className="line-item" title={String(s.attrs.sql ?? s.name)}>
                        <span>{String(s.attrs.sql ?? s.name)}</span>
                        <span>{ms(s.durationMs)}</span>
                      </div>
                    ) as Node,
                )}
              </div>
            ) as Node)}
      </section>
    </aside>
  ) as Node;
}

function Overview({ trace }: { trace: Trace }): Node {
  const error = typeof trace.attrs.error === "string" ? trace.attrs.error : null;
  const html = typeof trace.attrs.htmlBytes === "number" ? trace.attrs.htmlBytes : null;
  return (
    <main className="content" aria-label="Request">
      <div className="head">
        <div className="head-text">
          <h1 className="title mono">
            <span className="muted">{trace.kind === "rpc" ? "rpc" : trace.method}</span>{" "}
            {trace.kind === "rpc" ? traceLabel(trace).slice(4) : trace.path}
          </h1>
          <p className="subtitle">{subtitleFor(trace)}</p>
        </div>
        <div style="display: flex; flex-wrap: wrap; gap: 8px">
          <span className={`pill ${statusPillTone(trace.status)}`}>{String(trace.status)}</span>
          <span className="pill">{trace.kind}</span>
          {typeof trace.attrs.renderMode === "string"
            ? ((
                <a className="pill" href={viewHref("speed")}>
                  {`renderMode: ${trace.attrs.renderMode}`}
                </a>
              ) as Node)
            : null}
          {html === null ? null : ((<span className="pill">{`${bytes(html)} HTML`}</span>) as Node)}
        </div>
      </div>
      {error === null
        ? null
        : ((
            <div className="callout err" role="alert">
              <AlertIcon />
              <div style="display: flex; flex-direction: column; gap: 4px">
                <span className="callout-title">This request failed</span>
                <span className="mono" style="font-size: 12px">
                  {error}
                </span>
              </div>
            </div>
          ) as Node)}
      <Waterfall trace={trace} />
      <Exchange trace={trace} />
    </main>
  ) as Node;
}

export function RequestsView(): Node {
  return (
    <div className="layout">
      <RequestList />
      {view(
        () => selected.value,
        (trace) => {
          if (trace === null) {
            return (
              <main className="content">
                <div className="empty">
                  <strong>No requests yet</strong>
                  Open your app in another tab. Every page, route handler call and server function
                  call appears here with its full server waterfall.
                </div>
              </main>
            ) as Node;
          }
          return [(<Overview trace={trace} />) as Node, (<Detail trace={trace} />) as Node];
        },
      )}
    </div>
  ) as Node;
}
