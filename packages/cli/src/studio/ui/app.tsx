// Fast Studio UI — authored in Fast itself (dog-fooding). Compiled on demand by the
// dev server and mounted client-side into #studio-root. Uses only bare @fast/core
// imports so the shell's import map resolves them.

import { compute, For, h, query, Show, state } from "@fast/core";
import { live } from "@fast/core/client";

// Re-declared locally to avoid importing server-only types into the client bundle.
interface StudioRoute {
  path: string;
  kind: "page" | "api" | "ws";
  paramNames: string[];
  filePath: string;
  renderMode?: string;
  hasGuard?: boolean;
  serverNav?: boolean;
  methods?: string[];
  wsConnections?: number;
}

interface LogEntry {
  id: number;
  time: number;
  level: "info" | "warn" | "error";
  method: string;
  path: string;
  status: number;
  durationMs: number;
  kind: string;
  error?: string;
}

interface GraphNode {
  id: string;
  type: "state" | "store" | "compute" | "query";
  name?: string;
  value: unknown;
}
interface GraphEdge {
  from: string;
  to: string;
}
type GraphDiff =
  | { kind: "add"; node: GraphNode }
  | { kind: "remove"; id: string }
  | { kind: "change"; id: string; value: unknown }
  | { kind: "edges"; consumerId: string; producerIds: string[] };

type Panel = "routes" | "logs" | "reactivity" | "database" | "playground";
type Prefill = { path: string; method: string } | null;

interface SchemaColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  notNull: boolean;
  unique: boolean;
}
interface SchemaTable {
  name: string;
  columns: SchemaColumn[];
  rowCount: number;
}
interface FkEdge {
  from: string;
  to: string;
  column: string;
  references: string;
}
interface MigrationInfo {
  filename: string;
  status: "applied" | "pending";
  appliedAt?: string;
  hasDown: boolean;
}

// Shared app state. Fast's idiom for cross-component state is module-level signals
// (see PRODUCT.md) — passing a signal as a JSX prop makes the compiler wrap it in
// compute(), handing the child a read-only Computed instead of the writable signal.
const activePanel = state<Panel>("routes");
const playgroundPrefill = state<Prefill>(null);
// Studio mount path, resolved from the shell at boot.
let studioMountPath = "/__studio";

function openInPlayground(path: string, method: string): void {
  playgroundPrefill.value = { path, method };
  activePanel.value = "playground";
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------
function Sidebar(): Node {
  const navItem = (id: Panel, label: string): Node =>
    (
      <button
        className={compute(() => (activePanel.value === id ? "nav-item active" : "nav-item"))}
        onClick={() => (activePanel.value = id)}
      >
        {label}
      </button>
    ) as Node;

  return (
    <nav className="sidebar">
      <div className="brand">⚡ Fast Studio</div>
      {navItem("routes", "Routes")}
      {navItem("logs", "Logs")}
      {navItem("reactivity", "Reactivity")}
      {navItem("database", "Database")}
      {navItem("playground", "Playground")}
    </nav>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Route Explorer
// ---------------------------------------------------------------------------
function RoutesPanel(): Node {
  const q = query<StudioRoute[]>(() =>
    fetch(`${studioMountPath}/api/routes`).then((r) => r.json()),
  );
  const routes = compute(() => q.data.value ?? []);

  const row = (r: StudioRoute): Node =>
    (
      <tr key={r.path + r.kind}>
        <td className="mono">{r.path}</td>
        <td>
          <span className={`badge badge-${r.kind}`}>{r.kind}</span>
        </td>
        <td className="mono dim">
          {r.kind === "api" ? (r.methods ?? []).join(" ") : (r.renderMode ?? "")}
        </td>
        <td className="dim">{r.kind === "page" && r.hasGuard ? "guarded" : ""}</td>
        <td className="dim">{r.serverNav ? "server-nav" : ""}</td>
        <td className="dim">{r.kind === "ws" ? `${r.wsConnections ?? 0} conn` : ""}</td>
        <td>
          {r.kind === "ws" ? null : (
            <button
              className="btn-sm"
              onClick={() => openInPlayground(r.path, r.methods?.[0] ?? "GET")}
            >
              Try
            </button>
          )}
        </td>
      </tr>
    ) as Node;

  return (
    <section className="panel">
      <h1>Routes</h1>
      <Show
        when={q.loading}
        fallback={
          <table className="tbl">
            <thead>
              <tr>
                <th>Path</th>
                <th>Kind</th>
                <th>Mode / Methods</th>
                <th>Guard</th>
                <th>Nav</th>
                <th>WS</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <For each={routes}>{(r: StudioRoute) => row(r)}</For>
            </tbody>
          </table>
        }
      >
        <div className="empty">Loading routes…</div>
      </Show>
    </section>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Server Logs
// ---------------------------------------------------------------------------
function LogsPanel(): Node {
  const mountPath = studioMountPath;
  const logs = state<LogEntry[]>([]);
  const fLevel = state<"all" | "info" | "warn" | "error">("all");
  const fStatus = state<"all" | "2xx" | "4xx" | "5xx">("all");
  const fPath = state("");

  // Merge incoming entries, dedup by id, keep newest 500 in ascending id order.
  function addLogs(incoming: LogEntry[]): void {
    const seen = new Set(logs.value.map((e) => e.id));
    const merged = logs.value.slice();
    for (const e of incoming) {
      if (!seen.has(e.id)) {
        merged.push(e);
        seen.add(e.id);
      }
    }
    merged.sort((a, b) => a.id - b.id);
    logs.value = merged.slice(-500);
  }

  // Initial snapshot, then live stream.
  fetch(`${mountPath}/api/logs`)
    .then((r) => r.json())
    .then((entries: LogEntry[]) => addLogs(entries))
    .catch(() => {});
  const conn = live(`${mountPath}/events`);
  conn.on("message", (entry) => addLogs([entry as LogEntry]));

  const filtered = compute(() =>
    logs.value
      .slice()
      .reverse()
      .filter((e) => {
        if (fLevel.value !== "all" && e.level !== fLevel.value) return false;
        if (fStatus.value !== "all" && `${Math.floor(e.status / 100)}xx` !== fStatus.value) {
          return false;
        }
        if (fPath.value && !e.path.startsWith(fPath.value)) return false;
        return true;
      }),
  );

  const row = (e: LogEntry): Node =>
    (
      <tr key={String(e.id)} className={`log log-${e.level}`}>
        <td className="dim">{new Date(e.time).toLocaleTimeString()}</td>
        <td className="mono">{e.method}</td>
        <td className="mono">{e.path}</td>
        <td className="mono">{String(e.status)}</td>
        <td className="dim">{`${e.durationMs}ms`}</td>
        <td>
          <span className={`badge badge-${e.kind}`}>{e.kind}</span>
        </td>
      </tr>
    ) as Node;

  return (
    <section className="panel">
      <h1>
        Server Logs <span className="conn-dot" title="live" />
      </h1>
      <div className="filters">
        <select
          onChange={(ev: Event) => (fLevel.value = (ev.target as HTMLSelectElement).value as never)}
        >
          <option value="all">All levels</option>
          <option value="info">info</option>
          <option value="warn">warn</option>
          <option value="error">error</option>
        </select>
        <select
          onChange={(ev: Event) =>
            (fStatus.value = (ev.target as HTMLSelectElement).value as never)
          }
        >
          <option value="all">All status</option>
          <option value="2xx">2xx</option>
          <option value="4xx">4xx</option>
          <option value="5xx">5xx</option>
        </select>
        <input
          type="text"
          placeholder="path prefix…"
          onInput={(ev: Event) => (fPath.value = (ev.target as HTMLInputElement).value)}
        />
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th>Time</th>
            <th>Method</th>
            <th>Path</th>
            <th>Status</th>
            <th>Duration</th>
            <th>Kind</th>
          </tr>
        </thead>
        <tbody>
          <For each={filtered}>{(e: LogEntry) => row(e)}</For>
        </tbody>
      </table>
      <Show when={compute(() => filtered.value.length === 0)}>
        <div className="empty">No requests yet — interact with your app.</div>
      </Show>
    </section>
  ) as Node;
}

// ---------------------------------------------------------------------------
// API Playground
// ---------------------------------------------------------------------------
function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return headers;
}

function PlaygroundPanel(): Node {
  const prefill = playgroundPrefill;
  const method = state("GET");
  const path = state("/");
  const reqType = state<"html" | "nav" | "api">("html");
  const headersText = state("");
  const bodyText = state("");

  const respStatus = state<number | null>(null);
  const respTime = state<number | null>(null);
  const respHeaders = state("");
  const respBody = state("");
  const errorMsg = state("");
  const sending = state(false);

  // Apply a Route Explorer "Try it" deep-link (now and on future clicks).
  if (prefill.value) {
    path.value = prefill.value.path;
    method.value = prefill.value.method;
  }
  prefill.subscribe((p) => {
    if (p) {
      path.value = p.path;
      method.value = p.method;
    }
  });

  function effectiveHeaders(): Record<string, string> {
    const headers = parseHeaders(headersText.value);
    if (reqType.value === "nav") headers["X-Fast-Nav"] = "1";
    if (reqType.value === "api") headers["Accept"] = "application/json";
    return headers;
  }

  const curlSnippet = compute(() => {
    const headers = effectiveHeaders();
    const parts = [`curl -X ${method.value}`];
    for (const [k, v] of Object.entries(headers)) parts.push(`-H '${k}: ${v}'`);
    if (method.value !== "GET" && bodyText.value.trim()) parts.push(`-d '${bodyText.value}'`);
    parts.push(`'${path.value}'`);
    return parts.join(" ");
  });

  async function send(): Promise<void> {
    errorMsg.value = "";
    sending.value = true;
    try {
      const headers = effectiveHeaders();
      const init: RequestInit = { method: method.value, headers };
      if (method.value !== "GET" && method.value !== "HEAD" && bodyText.value.trim()) {
        init.body = bodyText.value;
        if (!headers["Content-Type"]) headers["Content-Type"] = "application/json";
      }
      const t0 = performance.now();
      const res = await fetch(path.value, init);
      const text = await res.text();
      respTime.value = Math.round(performance.now() - t0);
      respStatus.value = res.status;
      respHeaders.value = Array.from(res.headers.entries())
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n");
      try {
        respBody.value = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        respBody.value = text;
      }
    } catch (e) {
      errorMsg.value = e instanceof Error ? e.message : String(e);
    } finally {
      sending.value = false;
    }
  }

  return (
    <section className="panel">
      <h1>API Playground</h1>
      <div className="pg-row">
        <select
          className="pg-method"
          onChange={(ev: Event) => (method.value = (ev.target as HTMLSelectElement).value)}
        >
          <For each={["GET", "POST", "PUT", "PATCH", "DELETE"]}>
            {(m: string) => (<option value={m}>{m}</option>) as Node}
          </For>
        </select>
        <input
          className="pg-path mono"
          type="text"
          value={path}
          onInput={(ev: Event) => (path.value = (ev.target as HTMLInputElement).value)}
        />
        <button className="btn" onClick={() => void send()}>
          Send
        </button>
      </div>

      <div className="pg-types">
        <For each={["html", "nav", "api"]}>
          {(t: string) =>
            (
              <button
                className={compute(() => (reqType.value === t ? "type-btn active" : "type-btn"))}
                onClick={() => (reqType.value = t as never)}
              >
                {t.toUpperCase()}
              </button>
            ) as Node
          }
        </For>
      </div>

      <label className="pg-label">Headers (one per line, Key: Value)</label>
      <textarea
        className="mono"
        rows={3}
        onInput={(ev: Event) => (headersText.value = (ev.target as HTMLTextAreaElement).value)}
      />
      <label className="pg-label">Body (JSON)</label>
      <textarea
        className="mono"
        rows={4}
        onInput={(ev: Event) => (bodyText.value = (ev.target as HTMLTextAreaElement).value)}
      />

      <label className="pg-label">curl</label>
      <pre className="snippet">{curlSnippet}</pre>

      <Show when={compute(() => errorMsg.value !== "")}>
        <pre className="snippet error">{errorMsg}</pre>
      </Show>

      <Show when={compute(() => respStatus.value !== null)}>
        <div className="pg-response">
          <div className="pg-status">
            {compute(() => `${respStatus.value} · ${respTime.value}ms`)}
          </div>
          <label className="pg-label">Response headers</label>
          <pre className="snippet">{respHeaders}</pre>
          <label className="pg-label">Response body</label>
          <pre className="snippet">{respBody}</pre>
        </div>
      </Show>
    </section>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Reactivity Graph — live dependency graph drawn on a canvas (h() has no SVG
// namespace, and a graph is inherently imperative to draw). The panel uses Fast
// for its shell/state; the canvas is redrawn on snapshot, live diffs, and clicks.
// ---------------------------------------------------------------------------
const TYPE_COLUMN: Record<GraphNode["type"], number> = { state: 0, store: 1, compute: 2, query: 3 };
const TYPE_COLOR: Record<GraphNode["type"], string> = {
  state: "#3b82f6",
  store: "#f59e0b",
  compute: "#22c55e",
  query: "#a855f7",
};
const COL_W = 220;
const ROW_H = 56;
const NODE_W = 170;
const NODE_H = 38;

function ReactivityPanel(): Node {
  const mountPath = studioMountPath;
  const nodeCount = state(0);

  let nodes: GraphNode[] = [];
  let edges: GraphEdge[] = [];
  const pos = new Map<string, { x: number; y: number }>();
  let selected: string | null = null;
  let cycleIds = new Set<string>();

  const canvas = h("canvas", {
    style: { display: "block", cursor: "pointer" },
  }) as unknown as HTMLCanvasElement;

  function layout(): void {
    pos.clear();
    const perColumn = new Map<number, number>();
    // Stable order: by type column, then name/id.
    const sorted = nodes.slice().sort((a, b) => {
      const c = TYPE_COLUMN[a.type] - TYPE_COLUMN[b.type];
      return c !== 0 ? c : (a.name ?? a.id).localeCompare(b.name ?? b.id);
    });
    for (const n of sorted) {
      const col = TYPE_COLUMN[n.type];
      const row = perColumn.get(col) ?? 0;
      perColumn.set(col, row + 1);
      pos.set(n.id, { x: col * COL_W + 30, y: row * ROW_H + 30 });
    }
    const maxRows = Math.max(1, ...Array.from(perColumn.values()));
    const dpr = window.devicePixelRatio || 1;
    const w = 4 * COL_W + 60;
    const h2 = maxRows * ROW_H + 60;
    canvas.width = w * dpr;
    canvas.height = h2 * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h2}px`;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function detectCycles(): Set<string> {
    const adj = new Map<string, string[]>();
    for (const e of edges) (adj.get(e.to) ?? adj.set(e.to, []).get(e.to))!.push(e.from);
    const inCycle = new Set<string>();
    const st = new Map<string, number>(); // 0 visiting, 1 done
    const stack: string[] = [];
    function visit(id: string): void {
      const s = st.get(id);
      if (s === 1) return;
      if (s === 0) {
        const i = stack.indexOf(id);
        if (i !== -1) for (const x of stack.slice(i)) inCycle.add(x);
        return;
      }
      st.set(id, 0);
      stack.push(id);
      for (const p of adj.get(id) ?? []) visit(p);
      stack.pop();
      st.set(id, 1);
    }
    for (const n of nodes) if (!st.has(n.id)) visit(n.id);
    return inCycle;
  }

  function neighborsOf(id: string): Set<string> {
    const set = new Set<string>([id]);
    for (const e of edges) {
      if (e.from === id) set.add(e.to);
      if (e.to === id) set.add(e.from);
    }
    return set;
  }

  let drawScheduled = false;
  function scheduleDraw(): void {
    if (drawScheduled) return;
    drawScheduled = true;
    requestAnimationFrame(() => {
      drawScheduled = false;
      draw();
    });
  }

  function draw(): void {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    const active = selected ? neighborsOf(selected) : null;

    // Edges (producer → consumer).
    for (const e of edges) {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) continue;
      const dim = active && !(active.has(e.from) && active.has(e.to));
      ctx.strokeStyle = dim ? "#1e2230" : "#4b5563";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x + NODE_W, a.y + NODE_H / 2);
      ctx.lineTo(b.x, b.y + NODE_H / 2);
      ctx.stroke();
    }

    // Nodes.
    for (const n of nodes) {
      const p = pos.get(n.id);
      if (!p) continue;
      const dim = active && !active.has(n.id);
      const isCycle = cycleIds.has(n.id);
      ctx.globalAlpha = dim ? 0.3 : 1;
      ctx.fillStyle = "#11141b";
      ctx.strokeStyle = isCycle ? "#ef4444" : TYPE_COLOR[n.type];
      ctx.lineWidth = n.id === selected ? 2.5 : isCycle ? 2 : 1.2;
      roundRect(ctx, p.x, p.y, NODE_W, NODE_H, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = TYPE_COLOR[n.type];
      ctx.font = "10px ui-monospace, monospace";
      ctx.fillText(n.type, p.x + 8, p.y + 13);
      ctx.fillStyle = "#e6e8ec";
      ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText(truncate(n.name ?? n.id, 22), p.x + 8, p.y + 26);
      ctx.fillStyle = "#8b929e";
      ctx.fillText(truncate(formatValue(n.value), 24), p.x + 8, p.y + 35);
      ctx.globalAlpha = 1;
    }
  }

  function hitTest(cx: number, cy: number): string | null {
    for (const n of nodes) {
      const p = pos.get(n.id);
      if (p && cx >= p.x && cx <= p.x + NODE_W && cy >= p.y && cy <= p.y + NODE_H) return n.id;
    }
    return null;
  }

  canvas.addEventListener("click", (ev: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    const id = hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
    selected = id === selected ? null : id;
    scheduleDraw();
  });

  function applyDiffs(diffs: GraphDiff[]): void {
    let structural = false;
    for (const d of diffs) {
      if (d.kind === "add") {
        const i = nodes.findIndex((n) => n.id === d.node.id);
        if (i === -1) nodes.push(d.node);
        else nodes[i] = d.node;
        structural = true;
      } else if (d.kind === "remove") {
        nodes = nodes.filter((n) => n.id !== d.id);
        edges = edges.filter((e) => e.from !== d.id && e.to !== d.id);
        structural = true;
      } else if (d.kind === "change") {
        const n = nodes.find((x) => x.id === d.id);
        if (n) n.value = d.value;
      } else if (d.kind === "edges") {
        edges = edges.filter((e) => e.to !== d.consumerId);
        for (const from of d.producerIds) edges.push({ from, to: d.consumerId });
        structural = true;
      }
    }
    if (structural) {
      cycleIds = detectCycles();
      layout();
      nodeCount.value = nodes.length;
    }
    scheduleDraw();
  }

  // Initial snapshot, then live diffs.
  fetch(`${mountPath}/api/reactivity`)
    .then((r) => r.json())
    .then((snap: { nodes: GraphNode[]; edges: GraphEdge[] }) => {
      nodes = snap.nodes ?? [];
      edges = snap.edges ?? [];
      cycleIds = detectCycles();
      layout();
      nodeCount.value = nodes.length;
      scheduleDraw();
    })
    .catch(() => {});
  const conn = live(`${mountPath}/reactivity-events`);
  conn.on("message", (diffs) => applyDiffs(diffs as GraphDiff[]));

  return (
    <section className="panel">
      <h1>
        Reactivity Graph <span className="conn-dot" title="live" />
      </h1>
      <div className="rg-legend">
        <span className="dim">{compute(() => `${nodeCount.value} nodes`)}</span>
        <span className="rg-key" style={{ color: TYPE_COLOR.state }}>
          ● state
        </span>
        <span className="rg-key" style={{ color: TYPE_COLOR.store }}>
          ● store
        </span>
        <span className="rg-key" style={{ color: TYPE_COLOR.compute }}>
          ● compute
        </span>
        <span className="rg-key" style={{ color: TYPE_COLOR.query }}>
          ● query
        </span>
        <span className="rg-key" style={{ color: "#ef4444" }}>
          ● cycle
        </span>
      </div>
      <Show
        when={compute(() => nodeCount.value > 0)}
        fallback={
          <div className="empty">
            Waiting for an app page to connect… open your app in another tab.
          </div>
        }
      >
        <div className="rg-canvas-wrap">{canvas}</div>
      </Show>
    </section>
  ) as Node;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function formatValue(v: unknown): string {
  if (typeof v === "string") return `"${v}"`;
  if (v === null) return "null";
  if (typeof v === "object") return Array.isArray(v) ? `[${v.length}]` : "{…}";
  return String(v);
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
function DatabasePanel(): Node {
  const mountPath = studioMountPath;
  const info = query<{ available: boolean; url?: string }>(() =>
    fetch(`${mountPath}/api/db`).then((r) => r.json()),
  );
  const schema = query<{ tables?: SchemaTable[]; fkEdges?: FkEdge[] }>(() =>
    fetch(`${mountPath}/api/db/schema`).then((r) => r.json()),
  );
  const migrations = query<{ migrations?: MigrationInfo[] }>(() =>
    fetch(`${mountPath}/api/db/migrations`).then((r) => r.json()),
  );

  const tables = compute(() => schema.data.value?.tables ?? []);
  const fkEdges = compute(() => schema.data.value?.fkEdges ?? []);
  const migs = compute(() => migrations.data.value?.migrations ?? []);

  const sql = state("SELECT 1");
  const dangerousWrite = state(false);
  const queryResult = state<{
    columns?: string[];
    rows?: Array<Record<string, unknown>>;
    durationMs?: number;
    error?: string;
  } | null>(null);
  const actionMsg = state("");

  async function post(path: string, body?: unknown): Promise<Record<string, unknown>> {
    const res = await fetch(`${mountPath}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return (await res.json()) as Record<string, unknown>;
  }

  async function runSql(): Promise<void> {
    queryResult.value = await post("/api/db/query", {
      sql: sql.value,
      dangerousWrite: dangerousWrite.value,
    });
  }
  async function doMigrate(): Promise<void> {
    const r = await post("/api/db/migrate");
    actionMsg.value = r.error ? String(r.error) : "Migrations applied.";
    migrations.refetch();
    schema.refetch();
  }
  async function doRollback(): Promise<void> {
    const r = await post("/api/db/rollback");
    actionMsg.value = r.error ? String(r.error) : "Rolled back last migration.";
    migrations.refetch();
    schema.refetch();
  }
  async function doSeed(reset: boolean): Promise<void> {
    const r = await post("/api/db/seed", { reset });
    actionMsg.value = r.error ? String(r.error) : reset ? "Reset + seeded." : "Seeded.";
    schema.refetch();
  }

  const tableCard = (t: SchemaTable): Node =>
    (
      <div className="db-table" key={t.name}>
        <div className="db-table-head">
          <span className="mono">{t.name}</span>
          <span className="dim">{`${t.rowCount} rows`}</span>
        </div>
        <For each={t.columns}>
          {(c: SchemaColumn) =>
            (
              <div className="db-col" key={c.name}>
                <span className="mono">{c.name}</span>
                <span className="dim mono">{c.type}</span>
                {c.primaryKey ? <span className="badge badge-page">pk</span> : null}
                {c.unique && !c.primaryKey ? <span className="badge badge-ws">uniq</span> : null}
              </div>
            ) as Node
          }
        </For>
      </div>
    ) as Node;

  return (
    <section className="panel">
      <h1>Database</h1>
      <Show
        when={compute(() => info.data.value?.available === true)}
        fallback={
          <div className="empty">
            No database configured. Add a <span className="mono">db/index.ts</span> exporting{" "}
            <span className="mono">createDb(...)</span>.
          </div>
        }
      >
        <div className="db-grid">
          <div className="db-section">
            <h2>Schema</h2>
            <div className="db-tables">
              <For each={tables}>{(t: SchemaTable) => tableCard(t)}</For>
            </div>
            <Show when={compute(() => fkEdges.value.length > 0)}>
              <div className="db-fks">
                <h3>Foreign keys</h3>
                <For each={fkEdges}>
                  {(e: FkEdge) =>
                    (
                      <div className="dim mono">{`${e.from}.${e.column} → ${e.to}.${e.references}`}</div>
                    ) as Node
                  }
                </For>
              </div>
            </Show>
          </div>

          <div className="db-section">
            <h2>Migrations</h2>
            <div className="db-actions">
              <button className="btn-sm" onClick={() => void doMigrate()}>
                Apply pending
              </button>
              <button className="btn-sm" onClick={() => void doRollback()}>
                Rollback last
              </button>
              <button className="btn-sm" onClick={() => void doSeed(false)}>
                Run seed
              </button>
              <button className="btn-sm" onClick={() => void doSeed(true)}>
                Reset + seed
              </button>
            </div>
            <Show when={compute(() => actionMsg.value !== "")}>
              <div className="dim">{actionMsg}</div>
            </Show>
            <For each={migs}>
              {(m: MigrationInfo) =>
                (
                  <div className="db-mig" key={m.filename}>
                    <span className="mono">{m.filename}</span>
                    <span className={`badge badge-${m.status === "applied" ? "api" : "ws"}`}>
                      {m.status}
                    </span>
                  </div>
                ) as Node
              }
            </For>
          </div>

          <div className="db-section">
            <h2>Query runner</h2>
            <textarea
              className="mono"
              rows={3}
              onInput={(ev: Event) => (sql.value = (ev.target as HTMLTextAreaElement).value)}
            >
              SELECT 1
            </textarea>
            <div className="db-actions">
              <button className="btn" onClick={() => void runSql()}>
                Run
              </button>
              <label className="db-danger">
                <input
                  type="checkbox"
                  onChange={(ev: Event) =>
                    (dangerousWrite.value = (ev.target as HTMLInputElement).checked)
                  }
                />
                dangerous write
              </label>
            </div>
            <Show when={compute(() => queryResult.value !== null)}>
              <div className="db-result">
                <Show when={compute(() => Boolean(queryResult.value?.error))}>
                  <pre className="snippet error">
                    {compute(() => queryResult.value?.error ?? "")}
                  </pre>
                </Show>
                <Show when={compute(() => !queryResult.value?.error)}>
                  <div className="pg-status">
                    {compute(() => {
                      const ms = queryResult.value?.durationMs ?? 0;
                      const slow = ms > 100 ? " · SLOW" : "";
                      return `${queryResult.value?.rows?.length ?? 0} rows · ${ms}ms${slow}`;
                    })}
                  </div>
                  <pre className="snippet">
                    {compute(() => JSON.stringify(queryResult.value?.rows ?? [], null, 2))}
                  </pre>
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </Show>
    </section>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------
function StudioApp(): Node {
  return (
    <div className="shell">
      <Sidebar />
      <main className="main">
        <Show when={compute(() => activePanel.value === "routes")}>
          <RoutesPanel />
        </Show>
        <Show when={compute(() => activePanel.value === "logs")}>
          <LogsPanel />
        </Show>
        <Show when={compute(() => activePanel.value === "reactivity")}>
          <ReactivityPanel />
        </Show>
        <Show when={compute(() => activePanel.value === "database")}>
          <DatabasePanel />
        </Show>
        <Show when={compute(() => activePanel.value === "playground")}>
          <PlaygroundPanel />
        </Show>
      </main>
    </div>
  ) as Node;
}

const root = typeof document !== "undefined" ? document.getElementById("studio-root") : null;
if (root) {
  studioMountPath = root.getAttribute("data-mount-path") ?? "/__studio";
  root.replaceChildren(StudioApp());
}
