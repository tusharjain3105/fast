// Playground (PRD-81 task 5, PRD-82): Postman for this app, with nothing to
// import. Endpoints are read from the app; every request is sent by Studio's
// server with the chosen profile's cookies, optionally as a dry run; server
// functions get a form typed from their source, and a call can become a test.

import { compute, Show, state } from "@fast/core";

import {
  argsFromForm,
  edgeCases,
  emptyValue,
  fieldKind,
  type FieldValue,
  type Param,
  signatureText,
} from "./form";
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
  routesDir,
  statusPillTone,
  statusTone,
  type Trace,
  traceLabel,
  traces,
  view,
} from "./shared";
import { waterfall } from "./waterfall";

interface RpcFunction {
  kind: "rpc";
  id: string;
  name: string;
  module: string;
  signature: { params: readonly Param[]; returns: string | null } | null;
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
  params: readonly string[];
}
interface SocketEndpoint {
  kind: "ws";
  path: string;
  file: string;
}
type Endpoint = RpcFunction | RouteEndpoint | PageEndpoint | SocketEndpoint;

interface Catalog {
  functions: { module: string; items: readonly RpcFunction[] }[];
  routes: readonly RouteEndpoint[];
  pages: readonly PageEndpoint[];
  sockets: readonly SocketEndpoint[];
}

interface CallResult {
  status: number;
  ok: boolean;
  durationMs: number;
  sizeBytes: number;
  headers: readonly (readonly [string, string])[];
  body: string;
  traceId: string | null;
  dryRun?: { rolledBack: boolean; isolated: boolean };
}

interface Input {
  path: string;
  args: string;
  headers: string;
  body: string;
  pageMode: "html" | "nav";
}

interface HistoryEntry {
  key: string;
  who: "you" | "app";
  status: number;
  call: string;
  as: string;
  durationMs: number;
  endpointKey: string | null;
  input: Input | null;
}

type Tab = "body" | "headers" | "trace" | "effects" | "test";

// ---------------------------------------------------------------------------
// Profiles: "This tab", "Anonymous", and the developer's own. Browser only.
// ---------------------------------------------------------------------------
interface Profile {
  name: string;
  cookie: string;
}

const PROFILES_KEY = "fast-studio-profiles";
const TAB = "This tab";
const ANONYMOUS = "Anonymous";

function loadProfiles(): Profile[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROFILES_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (p): p is Profile => typeof p?.name === "string" && typeof p?.cookie === "string",
        )
      : [];
  } catch {
    return [];
  }
}

const profiles = state<Profile[]>(loadProfiles());
const profileName = state(TAB);
const addingProfile = state(false);
const newProfileName = state("");
const newProfileCookie = state("");

function saveProfiles(list: Profile[]): void {
  profiles.value = list;
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
  } catch {
    // Private windows refuse storage; the profile still works until the tab closes.
  }
}

function addProfile(): void {
  const name = newProfileName.value.trim();
  if (name === "" || name === TAB || name === ANONYMOUS) return;
  saveProfiles([
    ...profiles.value.filter((p) => p.name !== name),
    { name, cookie: newProfileCookie.value },
  ]);
  profileName.value = name;
  addingProfile.value = false;
  newProfileName.value = "";
  newProfileCookie.value = "";
}

function removeProfile(name: string): void {
  saveProfiles(profiles.value.filter((p) => p.name !== name));
  if (profileName.value === name) profileName.value = TAB;
}

function profilePayload(): { mode: "tab" } | { mode: "none" } | { mode: "custom"; cookie: string } {
  if (profileName.value === ANONYMOUS) return { mode: "none" };
  const custom = profiles.value.find((p) => p.name === profileName.value);
  return custom === undefined ? { mode: "tab" } : { mode: "custom", cookie: custom.cookie };
}

// ---------------------------------------------------------------------------
// Editor state
// ---------------------------------------------------------------------------
type FieldSignals = {
  raw: ReturnType<typeof state<string>>;
  checked: ReturnType<typeof state<boolean>>;
  missing: ReturnType<typeof state<boolean>>;
};

const catalog = state<Catalog | null>(null);
const search = state("");
const selectedKey = state<string | null>(null);
const path = state("/");
const args = state("[]");
const headersText = state("");
const bodyText = state("");
const pageMode = state<"html" | "nav">("html");
const formMode = state<"form" | "raw">("form");
const dbAvailable = state(false);
const dryRun = state(true);
const result = state<CallResult | null>(null);
const resultFor = state<{
  endpoint: Endpoint;
  args: unknown[];
  profile: string;
  dryRun: boolean;
} | null>(null);
const sendError = state("");
const sending = state(false);
const tab = state<Tab>("body");
const mine = state<HistoryEntry[]>([]);
const copied = state(false);
const testPreview = state<{ file: string; exists: boolean; source: string } | null>(null);
const testSaved = state("");

// The typed form's fields for the selected function, rebuilt when it changes.
let fields: FieldSignals[] = [];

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

function paramsOf(e: Endpoint | null): readonly Param[] | null {
  return e?.kind === "rpc" ? (e.signature?.params ?? null) : null;
}

function select(e: Endpoint, input: Input | null = null): void {
  selectedKey.value = keyOf(e);
  result.value = null;
  resultFor.value = null;
  sendError.value = "";
  testPreview.value = null;
  testSaved.value = "";
  tab.value = "body";
  path.value = input?.path ?? (e.kind === "rpc" ? "" : e.path);
  args.value = input?.args ?? "[]";
  headersText.value = input?.headers ?? "";
  bodyText.value = input?.body ?? (e.kind === "route" && e.method !== "GET" ? "{\n  \n}" : "");
  pageMode.value = input?.pageMode ?? "html";
  formMode.value = paramsOf(e) === null ? "raw" : "form";
  // The form's fields are rebuilt synchronously when the selection changes above.
  if (input !== null && paramsOf(e) !== null) fillFieldsFromArgs(input.args);
}

async function loadCatalog(): Promise<void> {
  try {
    catalog.value = await getJson<Catalog>("/api/endpoints");
    const first = selected.value;
    if (first !== null && selectedKey.value === null) select(first);
  } catch {
    catalog.value = { functions: [], routes: [], pages: [], sockets: [] };
  }
  try {
    dbAvailable.value = (await getJson<{ available: boolean }>("/api/db")).available === true;
  } catch {
    dbAvailable.value = false;
  }
}
void loadCatalog();

// ---------------------------------------------------------------------------
// Typed form <-> arguments
// ---------------------------------------------------------------------------
function fieldValues(): FieldValue[] {
  return fields.map((f) => ({
    raw: f.raw.value,
    checked: f.checked.value,
    missing: f.missing.value,
  }));
}

function currentArgs(e: RpcFunction): unknown[] {
  const params = paramsOf(e);
  if (params !== null && formMode.value === "form") return argsFromForm(params, fieldValues());
  let parsed: unknown;
  try {
    parsed = JSON.parse(args.value);
  } catch {
    throw new Error('Arguments must be a JSON array, for example ["Buy milk"].');
  }
  if (!Array.isArray(parsed)) throw new Error("Arguments must be a JSON array.");
  return parsed;
}

function fillFieldsFromArgs(raw: string): void {
  let parsed: unknown[] = [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (Array.isArray(value)) parsed = value;
  } catch {
    return;
  }
  const params = paramsOf(selected.value) ?? [];
  params.forEach((p, i) => {
    const f = fields[i];
    if (f === undefined) return;
    const v = parsed[i];
    f.missing.value = i >= parsed.length;
    if (fieldKind(p.type) === "boolean") f.checked.value = v === true;
    else if (fieldKind(p.type) === "json") f.raw.value = v === undefined ? "" : JSON.stringify(v);
    else f.raw.value = v === undefined || v === null ? "" : String(v);
  });
}

function setFormMode(mode: "form" | "raw"): void {
  const e = selected.value;
  if (e?.kind !== "rpc" || mode === formMode.value) return;
  sendError.value = "";
  if (mode === "raw") {
    try {
      args.value = JSON.stringify(currentArgs(e));
    } catch (error) {
      sendError.value = error instanceof Error ? error.message : String(error);
      return;
    }
  } else {
    fillFieldsFromArgs(args.value);
  }
  formMode.value = mode;
}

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

// A client navigation's partial lives at the page's path under this prefix
// (@fast/core router/nav-url.ts).
const NAV_PATH_PREFIX = "/__fast/nav";

/** The path a request for `e` is sent to: a page's nav partial has its own URL. */
function pathFor(e: Endpoint): string {
  return e.kind === "page" && pageMode.value === "nav"
    ? `${NAV_PATH_PREFIX}${path.value}`
    : path.value;
}

function requestFor(e: Endpoint): {
  method: string;
  headers: Record<string, string>;
  body?: string;
} {
  const headers = parseHeaders(headersText.value);
  if (e.kind === "page") {
    if (pageMode.value !== "nav") headers.Accept = "text/html";
    return { method: "GET", headers };
  }
  const method = e.kind === "route" ? e.method : "GET";
  if (headers.Accept === undefined) headers.Accept = "application/json";
  if (method === "GET" || method === "HEAD" || bodyText.value.trim() === "")
    return { method, headers };
  if (headers["Content-Type"] === undefined) headers["Content-Type"] = "application/json";
  return { method, headers, body: bodyText.value };
}

function currentInput(e: Endpoint, sentArgs: unknown[]): Input {
  return {
    path: path.value,
    args: e.kind === "rpc" ? JSON.stringify(sentArgs) : args.value,
    headers: headersText.value,
    body: bodyText.value,
    pageMode: pageMode.value,
  };
}

const useDryRun = compute(() => dbAvailable.value && dryRun.value);

async function send(): Promise<void> {
  const e = selected.value;
  if (e === null || e.kind === "ws" || sending.value) return;
  sending.value = true;
  sendError.value = "";
  testPreview.value = null;
  testSaved.value = "";
  try {
    const profile = profilePayload();
    const dry = useDryRun.value;
    let sentArgs: unknown[] = [];
    let res: CallResult | { error: string };
    if (e.kind === "rpc") {
      sentArgs = currentArgs(e);
      res = await postJson<CallResult | { error: string }>("/api/playground/rpc", {
        id: e.id,
        args: sentArgs,
        profile,
        dryRun: dry,
      });
    } else {
      const { method, headers, body } = requestFor(e);
      res = await postJson<CallResult | { error: string }>("/api/playground/send", {
        method,
        path: pathFor(e),
        headers,
        body,
        profile,
        dryRun: dry,
      });
    }
    if (!("status" in res)) throw new Error(res.error);
    result.value = res;
    resultFor.value = { endpoint: e, args: sentArgs, profile: profileName.value, dryRun: dry };
    if (tab.value === "test" && e.kind !== "rpc") tab.value = "body";
    if (tab.value === "test") void previewTest();
    mine.value = [
      {
        key: res.traceId ?? `you-${Date.now()}`,
        who: "you" as const,
        status: res.status,
        call:
          e.kind === "rpc"
            ? `${e.name}(${JSON.stringify(sentArgs).slice(1, -1)})`
            : `${requestFor(e).method} ${path.value}`,
        as: `${profileName.value}${dry ? ", dry" : ""}`,
        durationMs: res.durationMs,
        endpointKey: keyOf(e),
        input: currentInput(e, sentArgs),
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
    let sentArgs: unknown[] = [];
    try {
      sentArgs = currentArgs(e);
    } catch {
      // Copied with no arguments; the editor shows the error on send.
    }
    // Through Studio, which encodes the arguments with the rpc codec on the way.
    text = curlFor(
      "POST",
      `${location.origin}${mountPath}/api/playground/rpc`,
      { "Content-Type": "application/json" },
      JSON.stringify({ id: e.id, args: sentArgs, profile: profilePayload() }),
    );
  } else {
    const { method, headers, body } = requestFor(e);
    const custom = profilePayload();
    if (custom.mode === "custom" && custom.cookie !== "") headers.Cookie = custom.cookie;
    text = curlFor(method, `${location.origin}${pathFor(e)}`, headers, body);
  }
  if (await copyText(text)) {
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  }
}

// ---------------------------------------------------------------------------
// As a test
// ---------------------------------------------------------------------------
function savedCall(): Record<string, unknown> | null {
  const r = result.value;
  const meta = resultFor.value;
  if (r === null || meta === null || meta.endpoint.kind !== "rpc") return null;
  let value: unknown;
  let error: string | undefined;
  try {
    const parsed = JSON.parse(r.body) as unknown;
    if (r.ok) value = parsed;
    else error = (parsed as { error?: string }).error;
  } catch {
    // Not JSON; the test asserts the status only.
  }
  return {
    module: meta.endpoint.module,
    name: meta.endpoint.name,
    args: meta.args,
    profile: meta.profile + (meta.dryRun ? " (dry run)" : ""),
    status: r.status,
    value,
    error,
    rollback: meta.dryRun,
  };
}

async function previewTest(): Promise<void> {
  const call = savedCall();
  if (call === null) return;
  const res = await postJson<{ file: string; exists: boolean; source: string } | { error: string }>(
    "/api/playground/save-test",
    { call, profile: profilePayload(), write: false },
  );
  if ("error" in res) sendError.value = res.error;
  else testPreview.value = res;
}

async function saveTest(): Promise<void> {
  const call = savedCall();
  if (call === null) return;
  const res = await postJson<{ file: string; created: boolean } | { error: string }>(
    "/api/playground/save-test",
    { call, profile: profilePayload(), write: true },
  );
  if ("error" in res) {
    testSaved.value = "";
    sendError.value = res.error;
  } else {
    testSaved.value = `${res.created ? "Created" : "Added to"} ${res.file}`;
  }
}

function openTab(next: Tab): void {
  tab.value = next;
  if (next === "test" && testPreview.value === null) void previewTest();
}

// ---------------------------------------------------------------------------
// History: your calls, then the app's own recent calls from the trace buffer
// ---------------------------------------------------------------------------
function routeMatches(pattern: string, pathname: string): boolean {
  const want = pattern.split("/").filter(Boolean);
  const got = pathname.split("/").filter(Boolean);
  return want.length === got.length && want.every((s, i) => s.startsWith(":") || s === got[i]);
}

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
      as: "",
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
      {view(
        () => [catalog.value, search.value] as const,
        ([c]) => {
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
                (s) =>
                  (<EndpointButton e={s} verb="WS" verbClass="muted" label={s.path} />) as Node,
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
        },
      )}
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
            (
              <span className="sig">
                {e.signature === null
                  ? e.module
                  : signatureText(e.signature.params, e.signature.returns)}
              </span>
            ) as Node,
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

function CallAs(): Node {
  return (
    <div className="call-as">
      <div className="seg" role="group" aria-label="Call as">
        <span className="seg-label">Call as</span>
        {view(
          () => profiles.value,
          (list) =>
            [TAB, ANONYMOUS, ...list.map((p) => p.name)].map(
              (name) =>
                (
                  <button
                    type="button"
                    aria-pressed={compute(() => profileName.value === name)}
                    title={
                      profiles.value.find((p) => p.name === name)?.cookie ??
                      (name === TAB ? "The cookies of this browser tab" : "No cookies")
                    }
                    onClick={() => (profileName.value = name)}
                  >
                    {name}
                  </button>
                ) as Node,
            ),
        )}
        <button
          type="button"
          aria-label="Add a profile"
          title="Add a profile: a name and the cookies it sends"
          aria-expanded={compute(() => addingProfile.value)}
          onClick={() => (addingProfile.value = !addingProfile.value)}
        >
          +
        </button>
      </div>
      <Show when={addingProfile}>
        <div className="popover card" role="dialog" aria-label="New profile">
          <div className="card-body">
            <label className="field">
              <span className="field-label">
                <span className="name">name</span>
              </span>
              <input className="input" type="text" placeholder="ada" bind:value={newProfileName} />
            </label>
            <label className="field">
              <span className="field-label">
                <span className="name">cookies</span>
                <span className="hint">as a Cookie header; kept in this browser only</span>
              </span>
              <input
                className="input mono"
                type="text"
                placeholder="user=ada"
                bind:value={newProfileCookie}
                spellcheck={false}
              />
            </label>
            <div className="call-bar">
              <button type="button" className="btn btn-primary" onClick={addProfile}>
                Save profile
              </button>
              <button type="button" className="btn" onClick={() => (addingProfile.value = false)}>
                Cancel
              </button>
            </div>
            {compute(() =>
              profiles.value.length === 0
                ? null
                : ((
                    <div style="display: flex; flex-direction: column; gap: 6px">
                      {profiles.value.map(
                        (p) =>
                          (
                            <div className="line-item">
                              <span>{`${p.name}: ${p.cookie || "no cookies"}`}</span>
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() => removeProfile(p.name)}
                              >
                                Remove
                              </button>
                            </div>
                          ) as Node,
                      )}
                    </div>
                  ) as Node),
            )}
          </div>
        </div>
      </Show>
    </div>
  ) as Node;
}

function TypedField({ param, index }: { param: Param; index: number }): Node {
  const initial = emptyValue(param);
  // Bound as plain locals: bind: writes to a signal, not to a field of an object.
  const raw = state(initial.raw);
  const checked = state(initial.checked);
  const missing = state(false);
  const f: FieldSignals = { raw, checked, missing };
  fields[index] = f;
  const kind = fieldKind(param.type);
  const hint = `${param.type}${param.optional ? ", optional" : ", required"}${param.defaultValue === undefined ? "" : `, default ${param.defaultValue}`}`;
  const heading = (
    <span className="field-label">
      <span className="name">{param.name}</span>
      <span className="hint">{hint}</span>
      {compute(() =>
        f.missing.value ? ((<span className="chip tone-warn">missing</span>) as Node) : null,
      )}
    </span>
  ) as Node;
  // A checkbox carries its own label, so it is not nested inside another one.
  const labelled =
    kind === "boolean"
      ? ((
          <div className="field">
            {heading}
            <label className="check">
              <input
                type="checkbox"
                aria-label={param.name}
                bind:checked={checked}
                disabled={missing}
              />
              {compute(() => (checked.value ? "true" : "false"))}
            </label>
          </div>
        ) as Node)
      : ((
          <label className="field">
            {heading}
            {kind === "json"
              ? ((
                  <textarea
                    className="textarea"
                    rows={3}
                    bind:value={raw}
                    disabled={missing}
                    spellcheck={false}
                    placeholder="JSON"
                  />
                ) as Node)
              : ((
                  <input
                    className={kind === "number" ? "input mono" : "input"}
                    type="text"
                    inputmode={kind === "number" ? "decimal" : "text"}
                    bind:value={raw}
                    disabled={missing}
                    spellcheck={false}
                  />
                ) as Node)}
          </label>
        ) as Node);
  return (
    <div className="field">
      {labelled}
      <div className="edge-cases" role="group" aria-label={`Edge cases for ${param.name}`}>
        {edgeCases(param).map(
          (c) =>
            (
              <button
                type="button"
                className="edge"
                aria-pressed={compute(() => (c.label === "missing" ? f.missing.value : false))}
                onClick={() => {
                  if (c.label === "missing") {
                    f.missing.value = !f.missing.value;
                    return;
                  }
                  f.missing.value = false;
                  if (c.value.raw !== undefined) f.raw.value = c.value.raw;
                }}
              >
                {c.label}
              </button>
            ) as Node,
        )}
      </div>
    </div>
  ) as Node;
}

function RpcInput({ e }: { e: RpcFunction }): Node {
  const params = paramsOf(e);
  fields = [];
  if (params === null) {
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
  const form = params.map((p, i) => (<TypedField param={p} index={i} />) as Node);
  return (
    <div style="display: flex; flex-direction: column; gap: 12px">
      <Show when={compute(() => formMode.value === "form")}>
        {params.length === 0
          ? ((<p className="prose">This function takes no arguments.</p>) as Node)
          : form}
      </Show>
      <Show when={compute(() => formMode.value === "raw")}>
        <label className="field">
          <span className="field-label">
            <span className="name">args</span>
            <span className="hint">JSON array, one entry per parameter</span>
          </span>
          <textarea className="textarea" rows={5} bind:value={args} spellcheck={false} />
        </label>
      </Show>
    </div>
  ) as Node;
}

function InputCard(): Node {
  return (
    <section className="card input-card" aria-label="Input">
      <div className="card-head">
        <span className="label">Input</span>
        {compute(() => {
          const e = selected.value;
          if (e?.kind === "rpc" && e.signature !== null) {
            return (
              <span className="muted" style="font-size: 12px">
                {"form from the type · "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setFormMode(formMode.value === "form" ? "raw" : "form")}
                >
                  {formMode.value === "form" ? "raw JSON" : "form"}
                </button>
              </span>
            ) as Node;
          }
          return (
            <span className="muted" style="font-size: 12px">
              {e?.kind === "rpc"
                ? "arguments, as a JSON array"
                : e?.kind === "page"
                  ? "rendered by the real page pipeline"
                  : "sent as written"}
            </span>
          ) as Node;
        })}
      </div>
      <div className="card-body">
        {view(
          () => selected.value,
          (e) => {
            if (e === null) return null;
            if (e.kind === "ws") {
              return (
                <p className="prose">
                  Websockets are listed so you can see them; calling one needs a socket client.
                </p>
              ) as Node;
            }
            if (e.kind === "rpc") return (<RpcInput e={e} />) as Node;
            const out: Node[] = [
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
              out.push(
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
                        aria-pressed={compute(() => pageMode.value === "html")}
                        onClick={() => (pageMode.value = "html")}
                      >
                        Full HTML
                      </button>
                      <button
                        type="button"
                        aria-pressed={compute(() => pageMode.value === "nav")}
                        onClick={() => (pageMode.value = "nav")}
                      >
                        Nav partial
                      </button>
                    </div>
                  </div>
                ) as Node,
              );
            }
            out.push(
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
              out.push(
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
            return out;
          },
        )}
        {view(
          () => dbAvailable.value,
          (available) =>
            available
              ? ((
                  <label className={compute(() => `dry-run ${dryRun.value ? "on" : "off"}`)}>
                    <input type="checkbox" bind:checked={dryRun} />
                    <span style="display: flex; flex-direction: column; gap: 1px">
                      <span style="font-weight: 600">Dry run</span>
                      <span style="font-size: 12px">
                        Runs in a transaction and rolls back. Your dev data stays as it is.
                      </span>
                    </span>
                  </label>
                ) as Node)
              : null,
        )}
        <Show when={compute(() => sendError.value !== "")}>
          <div className="callout err" role="alert" style="padding: 10px 12px; font-size: 12px">
            {sendError}
          </div>
        </Show>
      </div>
    </section>
  ) as Node;
}

const resultTrace = compute((): Trace | null => {
  const id = result.value?.traceId ?? null;
  return id === null ? null : (traces.value.find((t) => t.id === id) ?? null);
});

function TraceTab(): Node {
  return (
    <div style="padding: 12px 14px; display: flex; flex-direction: column; gap: 6px">
      {compute(() => {
        const id = result.value?.traceId ?? null;
        if (id === null) return (<p className="prose">This response carried no trace.</p>) as Node;
        const trace = resultTrace.value;
        if (trace === null) return (<p className="prose">Waiting for the trace…</p>) as Node;
        return [
          ...waterfall(trace, routesDir).map(
            (r) =>
              (
                <div className="mini-wf">
                  <span className="trunc" style={`padding-left: ${r.indent}`} title={r.name}>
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

const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;

function EffectsTab(): Node {
  return (
    <div style="padding: 12px 14px; display: flex; flex-direction: column; gap: 8px">
      {compute(() => {
        const r = result.value;
        const trace = resultTrace.value;
        if (r === null) return null;
        if (trace === null) return (<p className="prose">Waiting for the trace…</p>) as Node;
        const writes = trace.spans.filter(
          (s) => s.kind === "sql" && WRITE.test(String(s.attrs.sql ?? "")),
        );
        const out: Node[] = [
          (
            <span className="muted" style="font-size: 12px">
              {r.dryRun === undefined
                ? "What this call changed. It ran for real; turn Dry run on to roll writes back."
                : "What this call changed, rolled back after because Dry run was on."}
            </span>
          ) as Node,
        ];
        if (r.dryRun !== undefined && !r.dryRun.isolated) {
          out.push(
            (
              <div className="callout err" style="padding: 10px 12px; font-size: 12px">
                Another request waited too long and ran during this dry run; its writes were rolled
                back too.
              </div>
            ) as Node,
          );
        }
        if (writes.length === 0) {
          out.push((<p className="prose">No writes. The call only read the database.</p>) as Node);
        }
        for (const w of writes) {
          out.push(
            (
              <div className="effect">
                <span className="chip tone-srv">db</span>
                <span className="effect-sql" title={String(w.attrs.sql)}>
                  {String(w.attrs.sql)}
                </span>
                <span className="muted" style="font-size: 12px; white-space: nowrap">
                  {`${String(w.attrs.rows ?? 0)} ${w.attrs.rows === 1 ? "row" : "rows"}`}
                </span>
              </div>
            ) as Node,
          );
        }
        return out;
      })}
    </div>
  ) as Node;
}

function TestTab(): Node {
  return (
    <div style="padding: 12px 14px; display: flex; flex-direction: column; gap: 10px">
      {compute(() => {
        const preview = testPreview.value;
        if (resultFor.value?.endpoint.kind !== "rpc") {
          return (<p className="prose">Server function calls can be saved as tests.</p>) as Node;
        }
        if (preview === null) return (<p className="prose">Writing the test…</p>) as Node;
        return [
          (<pre className="code sunk">{preview.source}</pre>) as Node,
          (
            <div className="call-bar">
              <button type="button" className="btn btn-primary" onClick={() => void saveTest()}>
                {`Save to ${preview.file}`}
              </button>
              <span className="toast" role="status">
                {compute(
                  () =>
                    testSaved.value ||
                    (preview.exists ? "Appends to the existing file." : "Creates the file."),
                )}
              </span>
            </div>
          ) as Node,
        ];
      })}
    </div>
  ) as Node;
}

function ResponseCard(): Node {
  const tabs = compute((): { id: Tab; label: string }[] => [
    { id: "body", label: "Body" },
    { id: "headers", label: "Headers" },
    { id: "trace", label: "Trace" },
    { id: "effects", label: "Side effects" },
    ...(selected.value?.kind === "rpc" ? [{ id: "test" as const, label: "As a test" }] : []),
  ]);
  return (
    <section className="card response-card" aria-label="Response">
      <div className="card-head" style="padding: 8px 10px 8px 14px">
        <div style="display: flex; align-items: center; gap: 8px" className="mono">
          {compute(() => {
            const r = result.value;
            if (r === null) {
              return (
                <span className="muted" style="font-size: 12px; font-family: Geist, sans-serif">
                  {sending.value ? "Sending…" : "No response yet"}
                </span>
              ) as Node;
            }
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
                <span className="muted" style="font-size: 12px">
                  {`${ms(r.durationMs)} · ${bytes(r.sizeBytes)}${r.dryRun === undefined ? "" : " · dry run"}`}
                </span>
              ) as Node,
            ];
          })}
        </div>
        <div className="tabs" role="tablist" aria-label="Response views">
          {view(
            () => tabs.value,
            (list) =>
              list.map(
                (t) =>
                  (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={compute(() => tab.value === t.id)}
                      onClick={() => openTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ) as Node,
              ),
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
        if (tab.value === "effects") return (<EffectsTab />) as Node;
        if (tab.value === "test") return (<TestTab />) as Node;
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
                <span className="trunc">{h.call}</span>
                <span className="muted trunc">{h.as}</span>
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
          <CallAs />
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
