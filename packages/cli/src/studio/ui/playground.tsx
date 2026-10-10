// Playground (PRD-63 task 5): Postman for this app, with nothing to import. The
// endpoint list is read from the app, server functions are called through the
// app's own rpc endpoint, and every response links to its trace.

import { compute, Show, state } from "@fast/core";

import { SearchIcon } from "./icons";
import {
  bytes,
  copyText,
  curlFor,
  getJson,
  mountPath,
  ms,
  openTrace,
  postJson,
  statusPillTone,
  statusTone,
  type Trace,
  traceLabel,
  traces,
} from "./shared";
import { waterfall } from "./waterfall";

interface RpcFunction {
  kind: "rpc";
  id: string;
  name: string;
  module: string;
}
interface RouteEndpoint {
  kind: "route";
  method: string;
  path: string;
  file: string;
}
interface PageEndpoint {
  kind: "page";
  path: string;
  file: string;
  params: string[];
}
interface SocketEndpoint {
  kind: "ws";
  path: string;
  file: string;
}
type Endpoint = RpcFunction | RouteEndpoint | PageEndpoint | SocketEndpoint;

interface Catalog {
  functions: { module: string; items: RpcFunction[] }[];
  routes: RouteEndpoint[];
  pages: PageEndpoint[];
  sockets: SocketEndpoint[];
}

interface CallResult {
  status: number;
  ok: boolean;
  durationMs: number;
  sizeBytes: number;
  headers: [string, string][];
  body: string;
  traceId: string | null;
}

interface HistoryEntry {
  key: string;
  who: "you" | "app";
  status: number;
  call: string;
  durationMs: number;
  endpointKey: string | null;
  input: Input | null;
}

interface Input {
  path: string;
  args: string;
  headers: string;
  body: string;
  pageMode: "html" | "nav";
}

type Tab = "body" | "headers" | "trace";

const catalog = state<Catalog | null>(null);
const search = state("");
const selectedKey = state<string | null>(null);
const path = state("/");
const args = state("[]");
const headersText = state("");
const bodyText = state("");
const pageMode = state<"html" | "nav">("html");
const result = state<CallResult | null>(null);
const sendError = state("");
const sending = state(false);
const tab = state<Tab>("body");
const mine = state<HistoryEntry[]>([]);
const copied = state(false);

function keyOf(e: Endpoint): string {
  if (e.kind === "rpc") return `rpc:${e.id}`;
  if (e.kind === "route") return `route:${e.method}:${e.path}`;
  return `${e.kind}:${e.path}`;
}

const allEndpoints = compute((): Endpoint[] => {
  const c = catalog.value;
  if (c === null) return [];
  return [...c.functions.flatMap((g) => g.items), ...c.routes, ...c.pages, ...c.sockets];
});

const selected = compute(
  (): Endpoint | null =>
    allEndpoints.value.find((e) => keyOf(e) === selectedKey.value) ??
    allEndpoints.value.find((e) => e.kind !== "ws") ??
    null,
);

function select(e: Endpoint, input: Input | null = null): void {
  selectedKey.value = keyOf(e);
  result.value = null;
  sendError.value = "";
  path.value = input?.path ?? (e.kind === "rpc" ? "" : e.path);
  args.value = input?.args ?? "[]";
  headersText.value = input?.headers ?? "";
  bodyText.value = input?.body ?? (e.kind === "route" && e.method !== "GET" ? "{\n  \n}" : "");
  pageMode.value = input?.pageMode ?? "html";
}

async function loadCatalog(): Promise<void> {
  try {
    catalog.value = await getJson<Catalog>("/api/endpoints");
    const first = selected.value;
    if (first !== null && selectedKey.value === null) select(first);
  } catch {
    catalog.value = { functions: [], routes: [], pages: [], sockets: [] };
  }
}
void loadCatalog();

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------
function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return headers;
}

function requestFor(e: Endpoint): {
  method: string;
  headers: Record<string, string>;
  body?: string;
} {
  const headers = parseHeaders(headersText.value);
  if (e.kind === "page") {
    if (pageMode.value === "nav") headers["X-Fast-Nav"] = "1";
    else headers.Accept = "text/html";
    return { method: "GET", headers };
  }
  const method = e.kind === "route" ? e.method : "GET";
  if (headers.Accept === undefined) headers.Accept = "application/json";
  if (method === "GET" || method === "HEAD" || bodyText.value.trim() === "")
    return { method, headers };
  if (headers["Content-Type"] === undefined) headers["Content-Type"] = "application/json";
  return { method, headers, body: bodyText.value };
}

function currentInput(): Input {
  return {
    path: path.value,
    args: args.value,
    headers: headersText.value,
    body: bodyText.value,
    pageMode: pageMode.value,
  };
}

async function send(): Promise<void> {
  const e = selected.value;
  if (e === null || e.kind === "ws" || sending.value) return;
  sending.value = true;
  sendError.value = "";
  try {
    let res: CallResult;
    if (e.kind === "rpc") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(args.value);
      } catch {
        throw new Error('Arguments must be a JSON array, for example ["Buy milk"].');
      }
      if (!Array.isArray(parsed)) throw new Error("Arguments must be a JSON array.");
      res = await postJson<CallResult>("/api/playground/rpc", { id: e.id, args: parsed });
      if ("error" in res && !("status" in res))
        throw new Error(String((res as { error: unknown }).error));
    } else {
      const { method, headers, body } = requestFor(e);
      const start = performance.now();
      const response = await fetch(path.value, { method, headers, body });
      const text = await response.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Not JSON: HTML or text, shown as it came.
      }
      res = {
        status: response.status,
        ok: response.ok,
        durationMs: performance.now() - start,
        sizeBytes: new TextEncoder().encode(text).length,
        headers: [...response.headers.entries()],
        body: pretty,
        traceId: response.headers.get("X-Fast-Trace"),
      };
    }
    result.value = res;
    mine.value = [
      {
        key: res.traceId ?? `you-${Date.now()}`,
        who: "you" as const,
        status: res.status,
        call:
          e.kind === "rpc"
            ? `${e.name}(${args.value === "[]" ? "" : args.value.slice(1, -1)})`
            : `${requestFor(e).method} ${path.value}`,
        durationMs: res.durationMs,
        endpointKey: keyOf(e),
        input: currentInput(),
      },
      ...mine.value,
    ].slice(0, 20);
  } catch (error) {
    sendError.value = error instanceof Error ? error.message : String(error);
  } finally {
    sending.value = false;
  }
}

function onKeyDown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void send();
  }
}

async function copyCurl(): Promise<void> {
  const e = selected.value;
  if (e === null || e.kind === "ws") return;
  let text: string;
  if (e.kind === "rpc") {
    let parsedArgs: unknown = [];
    try {
      parsedArgs = JSON.parse(args.value);
    } catch {
      // Copied with no arguments; the editor shows the parse error on send.
    }
    // Through Studio, which encodes the arguments with the rpc codec on the way.
    text = curlFor(
      "POST",
      `${location.origin}${mountPath}/api/playground/rpc`,
      { "Content-Type": "application/json" },
      JSON.stringify({ id: e.id, args: parsedArgs }),
    );
  } else {
    const { method, headers, body } = requestFor(e);
    text = curlFor(method, `${location.origin}${path.value}`, headers, body);
  }
  if (await copyText(text)) {
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  }
}

// ---------------------------------------------------------------------------
// History: your calls, then the app's own recent calls from the trace buffer
// ---------------------------------------------------------------------------
function endpointKeyForTrace(t: Trace): string | null {
  if (t.kind === "rpc" && typeof t.attrs.fn === "string") {
    const fn = t.attrs.fn;
    const match = allEndpoints.value.find(
      (e) => e.kind === "rpc" && `${e.module}#${e.name}` === fn,
    );
    return match === undefined ? null : keyOf(match);
  }
  if (t.kind === "api") {
    const match = allEndpoints.value.find(
      (e) => e.kind === "route" && e.method === t.method && routeMatches(e.path, t.path),
    );
    return match === undefined ? null : keyOf(match);
  }
  return null;
}

function routeMatches(pattern: string, pathname: string): boolean {
  const want = pattern.split("/").filter(Boolean);
  const got = pathname.split("/").filter(Boolean);
  return want.length === got.length && want.every((s, i) => s.startsWith(":") || s === got[i]);
}

const mineIds = compute(() => new Set(mine.value.map((m) => m.key)));

const history = compute((): HistoryEntry[] => {
  const app = traces.value
    // A Playground call is also a trace; it is listed once, as yours.
    .filter((t) => (t.kind === "rpc" || t.kind === "api") && !mineIds.value.has(t.id))
    .slice(-12)
    .reverse()
    .map((t): HistoryEntry => ({
      key: t.id,
      who: "app",
      status: t.status,
      call: traceLabel(t),
      durationMs: t.durationMs,
      endpointKey: endpointKeyForTrace(t),
      input:
        t.kind === "api"
          ? { path: t.path, args: "[]", headers: "", body: "", pageMode: "html" }
          : null,
    }));
  return [...mine.value.slice(0, 6), ...app].slice(0, 10);
});

function loadHistory(entry: HistoryEntry): void {
  const e = allEndpoints.value.find((x) => keyOf(x) === entry.endpointKey);
  if (e !== undefined) select(e, entry.input);
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
function matchesSearch(text: string): boolean {
  const q = search.value.trim().toLowerCase();
  return q === "" || text.toLowerCase().includes(q);
}

function EndpointButton({
  e,
  verb,
  verbClass,
  label,
}: {
  e: Endpoint;
  verb: string;
  verbClass: string;
  label: string;
}): Node {
  return (
    <button
      type="button"
      key={keyOf(e)}
      className="list-item ep-item sig"
      disabled={e.kind === "ws"}
      title={e.kind === "ws" ? "Websockets are listed here, not called" : label}
      aria-pressed={compute(() =>
        Boolean(selected.value !== null && keyOf(selected.value) === keyOf(e)),
      )}
      onClick={() => select(e)}
    >
      <span className={`verb ${verbClass}`}>{verb}</span>
      <span className="trunc">{label}</span>
    </button>
  ) as Node;
}

function EndpointList(): Node {
  return (
    <aside className="rail" aria-label="Endpoints">
      <label className="search">
        <SearchIcon />
        <span className="sr-only">Search endpoints</span>
        <input type="text" placeholder="Find a function or route" bind:value={search} />
      </label>
      <span className="rail-note">Found in your code. Nothing to import or keep in sync.</span>
      {compute(() => {
        const c = catalog.value;
        if (c === null) return (<p className="rail-note">Reading the app…</p>) as Node;
        const groups: Node[] = [];
        for (const g of c.functions) {
          const items = g.items.filter((f) => matchesSearch(`${f.name} ${g.module}`));
          if (items.length === 0) continue;
          groups.push(
            (
              <div className="group">
                <span className="eyebrow" title={g.module}>
                  {g.module.split("/").pop() ?? g.module}
                </span>
                {items.map(
                  (f) =>
                    (
                      <EndpointButton e={f} verb="rpc" verbClass="ink-sig" label={f.name} />
                    ) as Node,
                )}
              </div>
            ) as Node,
          );
        }
        const section = (title: string, items: Node[]): void => {
          if (items.length === 0) return;
          groups.push(
            (
              <div className="group">
                <span className="eyebrow">{title}</span>
                {items}
              </div>
            ) as Node,
          );
        };
        section(
          "API routes",
          c.routes
            .filter((r) => matchesSearch(`${r.method} ${r.path}`))
            .map(
              (r) =>
                (
                  <EndpointButton
                    e={r}
                    verb={r.method}
                    verbClass={r.method === "GET" ? "ink-ok" : "ink-srv"}
                    label={r.path}
                  />
                ) as Node,
            ),
        );
        section(
          "Pages",
          c.pages
            .filter((p) => matchesSearch(p.path))
            .map(
              (p) =>
                (<EndpointButton e={p} verb="PAGE" verbClass="muted" label={p.path} />) as Node,
            ),
        );
        section(
          "Live",
          c.sockets
            .filter((s) => matchesSearch(s.path))
            .map(
              (s) => (<EndpointButton e={s} verb="WS" verbClass="muted" label={s.path} />) as Node,
            ),
        );
        if (groups.length === 0) {
          return (
            <p className="rail-note" style="margin-top: 10px">
              {search.value === ""
                ? "No routes or server functions in this app yet."
                : "Nothing matches."}
            </p>
          ) as Node;
        }
        return groups;
      })}
    </aside>
  ) as Node;
}

function Target(): Node {
  return (
    <div className="call-target">
      {compute(() => {
        const e = selected.value;
        if (e === null) return (<span className="muted">Pick an endpoint</span>) as Node;
        if (e.kind === "rpc") {
          return [
            (<span className="chip tone-sig">rpc</span>) as Node,
            (<span>{e.name}</span>) as Node,
            (<span className="sig">{e.module}</span>) as Node,
          ];
        }
        const verb = e.kind === "route" ? e.method : e.kind === "page" ? "GET" : "WS";
        return [
          (
            <span className={`chip ${e.kind === "page" ? "tone-plain" : "tone-srv"}`}>{verb}</span>
          ) as Node,
          (<span>{e.path}</span>) as Node,
          (<span className="sig">{e.file}</span>) as Node,
        ];
      })}
    </div>
  ) as Node;
}

function InputCard(): Node {
  return (
    <section className="card input-card" aria-label="Input">
      <div className="card-head">
        <span className="label">Input</span>
        <span className="muted" style="font-size: 12px">
          {compute(() => {
            const e = selected.value;
            if (e?.kind === "rpc") return "arguments, as a JSON array";
            if (e?.kind === "page") return "rendered by the real page pipeline";
            return "sent as written";
          })}
        </span>
      </div>
      <div className="card-body">
        {compute(() => {
          const e = selected.value;
          if (e === null) return null;
          if (e.kind === "ws") {
            return (
              <p className="prose">
                Websockets are listed so you can see them; calling one needs a socket client.
              </p>
            ) as Node;
          }
          if (e.kind === "rpc") {
            return (
              <label className="field">
                <span className="field-label">
                  <span className="name">args</span>
                  <span className="hint">JSON array, one entry per parameter</span>
                </span>
                <textarea className="textarea" rows={5} bind:value={args} spellcheck={false} />
              </label>
            ) as Node;
          }
          const fields: Node[] = [
            (
              <label className="field">
                <span className="field-label">
                  <span className="name">path</span>
                  <span className="hint">
                    {e.kind === "page" && e.params.length > 0
                      ? `fill in :${e.params.join(", :")}`
                      : "with any query string"}
                  </span>
                </span>
                <input className="input mono" type="text" bind:value={path} spellcheck={false} />
              </label>
            ) as Node,
          ];
          if (e.kind === "page") {
            fields.push(
              (
                <div className="field">
                  <span className="field-label">
                    <span className="name">as</span>
                  </span>
                  <div
                    className="seg"
                    role="group"
                    aria-label="Request the page as"
                    style="align-self: flex-start"
                  >
                    <button
                      type="button"
                      aria-pressed={compute(() => Boolean(pageMode.value === "html"))}
                      onClick={() => (pageMode.value = "html")}
                    >
                      Full HTML
                    </button>
                    <button
                      type="button"
                      aria-pressed={compute(() => Boolean(pageMode.value === "nav"))}
                      onClick={() => (pageMode.value = "nav")}
                    >
                      Nav partial
                    </button>
                  </div>
                </div>
              ) as Node,
            );
          }
          fields.push(
            (
              <label className="field">
                <span className="field-label">
                  <span className="name">headers</span>
                  <span className="hint">one per line, Name: value</span>
                </span>
                <textarea
                  className="textarea"
                  rows={2}
                  bind:value={headersText}
                  spellcheck={false}
                  style="min-height: 64px"
                />
              </label>
            ) as Node,
          );
          if (e.kind === "route" && e.method !== "GET" && e.method !== "HEAD") {
            fields.push(
              (
                <label className="field">
                  <span className="field-label">
                    <span className="name">body</span>
                    <span className="hint">JSON</span>
                  </span>
                  <textarea
                    className="textarea"
                    rows={5}
                    bind:value={bodyText}
                    spellcheck={false}
                  />
                </label>
              ) as Node,
            );
          }
          return fields;
        })}
        <Show when={compute(() => sendError.value !== "")}>
          <div className="callout err" role="alert" style="padding: 10px 12px; font-size: 12px">
            {sendError}
          </div>
        </Show>
      </div>
    </section>
  ) as Node;
}

function TraceTab(): Node {
  return (
    <div style="padding: 12px 14px; display: flex; flex-direction: column; gap: 6px">
      {compute(() => {
        const id = result.value?.traceId ?? null;
        if (id === null) return (<p className="prose">This response carried no trace.</p>) as Node;
        const trace = traces.value.find((t) => t.id === id);
        if (trace === undefined) return (<p className="prose">Waiting for the trace…</p>) as Node;
        const rows = waterfall(trace);
        return [
          ...rows.map(
            (r) =>
              (
                <div className="mini-wf">
                  <span
                    className="trunc"
                    style={`padding-left: ${r.indent}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`}
                    title={r.name}
                  >
                    {r.name}
                  </span>
                  <span className="track">
                    <span className={r.fill} style={r.barStyle} />
                  </span>
                  <span className="muted" style="text-align: right">
                    {r.note.split(" · ")[0]}
                  </span>
                </div>
              ) as Node,
          ),
          (
            <button
              type="button"
              className="btn"
              style="align-self: flex-start; margin-top: 6px"
              onClick={() => openTrace(id)}
            >
              Open in Requests
            </button>
          ) as Node,
        ];
      })}
    </div>
  ) as Node;
}

function ResponseCard(): Node {
  const tabs: { id: Tab; label: string }[] = [
    { id: "body", label: "Body" },
    { id: "headers", label: "Headers" },
    { id: "trace", label: "Trace" },
  ];
  return (
    <section className="card response-card" aria-label="Response">
      <div className="card-head" style="padding: 8px 10px 8px 14px">
        <div style="display: flex; align-items: center; gap: 8px" className="mono">
          {compute(() => {
            const r = result.value;
            if (r === null)
              return (
                <span className="muted" style="font-size: 12px; font-family: Geist, sans-serif">
                  {sending.value ? "Sending…" : "No response yet"}
                </span>
              ) as Node;
            return [
              (
                <span
                  className={`chip ${statusPillTone(r.status)}`}
                  style="font-size: 12px; padding: 2px 8px"
                >
                  {String(r.status)}
                </span>
              ) as Node,
              (
                <span
                  className="muted"
                  style="font-size: 12px"
                >{`${ms(r.durationMs)} · ${bytes(r.sizeBytes)}`}</span>
              ) as Node,
            ];
          })}
        </div>
        <div className="tabs" role="tablist" aria-label="Response views">
          {tabs.map(
            (t) =>
              (
                <button
                  type="button"
                  role="tab"
                  aria-selected={compute(() => Boolean(tab.value === t.id))}
                  onClick={() => (tab.value = t.id)}
                >
                  {t.label}
                </button>
              ) as Node,
          )}
        </div>
      </div>
      {compute(() => {
        const r = result.value;
        if (r === null) {
          return (
            <p className="prose" style="padding: 14px">
              Send a request with the button above, or press ⌘↵ in any field.
            </p>
          ) as Node;
        }
        if (tab.value === "headers") {
          return (
            <pre className="response-pre">{r.headers.map(([k, v]) => `${k}: ${v}`).join("\n")}</pre>
          ) as Node;
        }
        if (tab.value === "trace") return (<TraceTab />) as Node;
        return (<pre className="response-pre">{r.body}</pre>) as Node;
      })}
    </section>
  ) as Node;
}

function History(): Node {
  return (
    <section className="card" aria-label="History">
      <div className="card-head">
        <span className="label">Recent calls, yours and the app's</span>
        <span className="muted" style="font-size: 12px">
          select one to load it here
        </span>
      </div>
      {compute(() => {
        const list = history.value;
        if (list.length === 0) {
          return (
            <p className="prose" style="padding: 14px">
              Calls you send, and the app's own API and server function calls, collect here.
            </p>
          ) as Node;
        }
        return list.map(
          (h) =>
            (
              <button
                type="button"
                className="history-row"
                disabled={h.endpointKey === null}
                onClick={() => loadHistory(h)}
              >
                <span className="muted">{h.who}</span>
                <span className={statusTone(h.status)}>{String(h.status)}</span>
                <span
                  className="trunc"
                  style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap"
                >
                  {h.call}
                </span>
                <span>{ms(h.durationMs)}</span>
              </button>
            ) as Node,
        );
      })}
    </section>
  ) as Node;
}

export function PlaygroundView(): Node {
  return (
    <div className="layout">
      <EndpointList />
      <main className="content" aria-label="Playground" onKeyDown={onKeyDown}>
        <div className="call-bar">
          <Target />
          <button type="button" className="btn btn-tall" onClick={() => void copyCurl()}>
            {compute(() => (copied.value ? "Copied" : "Copy as curl"))}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-tall"
            style="padding: 0 20px; font-weight: 700"
            disabled={compute(
              () => sending.value || selected.value === null || selected.value.kind === "ws",
            )}
            onClick={() => void send()}
          >
            Send <kbd>⌘↵</kbd>
          </button>
        </div>
        <div className="pg-cards">
          <InputCard />
          <ResponseCard />
        </div>
        <History />
      </main>
    </div>
  ) as Node;
}
