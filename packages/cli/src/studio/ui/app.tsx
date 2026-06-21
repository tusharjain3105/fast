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

type Panel = "routes" | "logs" | "playground";
type Prefill = { path: string; method: string } | null;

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
