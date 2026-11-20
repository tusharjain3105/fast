// The workbench's state (PRD-154 step 2): the area, Claude's size, the dev server's status,
// Claude's threads, and the page the app frame shows. Module-level signals, shared by every
// view; one WebSocket to Studio keeps them live.

import { compute, state } from "@fast/core";

import type { CheckpointEntry, GitInfo } from "../../checkpoint";
import type { ClaudeAvailability } from "../../claude-bridge";
import type { Thread, ThreadSummary } from "../../threads";
import { loadDetails } from "../exchange";
import type { PlanDoc } from "../onboarding/plan";
import { receivePlan } from "../onboarding/state";
import { type Trace, traces } from "../shared";
import { type BuildState, receiveBuild } from "./build-state";
import { receiveSettings, type SettingsView } from "./settings-state";

export type { ClaudeAvailability, CheckpointEntry, GitInfo, Thread, ThreadSummary };

const root = document.getElementById("studio-root");
export const appName = root?.getAttribute("data-app-name") ?? "app";
const appRoot = root?.getAttribute("data-app-root") ?? "";
/** The app's state when the page was served, until the socket says otherwise. */
export const initialAppState = root?.getAttribute("data-app-state") ?? "ready";

// ---------------------------------------------------------------------------
// Per-app memory: Claude's size, the open thread, a dismissed banner
// ---------------------------------------------------------------------------
function remembered(key: string): string | null {
  try {
    return localStorage.getItem(`fast-studio:${appRoot}:${key}`);
  } catch {
    return null;
  }
}

function remember(key: string, value: string | null): void {
  try {
    const full = `fast-studio:${appRoot}:${key}`;
    if (value === null) localStorage.removeItem(full);
    else localStorage.setItem(full, value);
  } catch {
    // Private windows refuse storage; the choice still holds for this tab.
  }
}

// ---------------------------------------------------------------------------
// Areas, in the hash so reload and back keep them
// ---------------------------------------------------------------------------
export type Area = "app" | "map" | "data" | "flows" | "inspect" | "history" | "settings";

export const AREAS: { id: Area; label: string }[] = [
  { id: "app", label: "App" },
  { id: "map", label: "Map" },
  { id: "data", label: "Data" },
  { id: "flows", label: "Flows" },
  { id: "inspect", label: "Inspect" },
  { id: "history", label: "History" },
  { id: "settings", label: "Settings" },
];

function areaFromHash(): Area {
  const id = location.hash.replace(/^#\/?/, "").split("/")[0];
  return AREAS.some((a) => Object.is(a.id, id)) ? (id as Area) : "app";
}

export const area = state<Area>(areaFromHash());
window.addEventListener("hashchange", () => {
  area.value = areaFromHash();
});

export function areaHref(id: Area): string {
  return `#/${id}`;
}

// ---------------------------------------------------------------------------
// Claude's size: a floating bar, a sidebar or full screen (Cmd J cycles)
// ---------------------------------------------------------------------------
export type Size = "bar" | "side" | "full";
export const SIZES: { id: Size; label: string; name: string }[] = [
  { id: "bar", label: "Bar", name: "Claude as a floating bar" },
  { id: "side", label: "Side", name: "Claude as a sidebar" },
  { id: "full", label: "Full", name: "Claude full screen" },
];

function storedSize(): Size {
  const value = remembered("size");
  return value === "side" || value === "full" ? value : "bar";
}

export const size = state<Size>(storedSize());

export function setSize(next: Size): void {
  size.value = next;
  remember("size", next);
}

export function cycleSize(): void {
  const order: Size[] = ["bar", "side", "full"];
  setSize(order[(order.indexOf(size.value) + 1) % order.length] as Size);
}

// ---------------------------------------------------------------------------
// The supervised app and its dev server
// ---------------------------------------------------------------------------
export interface StudioStatus {
  app: {
    state: "no-app" | "no-routes" | "ready";
    name: string | null;
    routeFiles: number;
    /** The untouched base `bun create fast --studio` wrote: onboarding, not the workbench. */
    fresh?: boolean;
  };
  /** PRD-159: advisories affecting the app's @fast/* and patch drift, one line each. */
  security?: { warnings: string[] };
  devServer: {
    state: string;
    url: string | null;
    restarts: number;
    lastExit: { code: number | null; signal: string | null } | null;
    backoffMs?: number | null;
    /** Which @fast/cli runs `fast dev`: the app's own, or Studio's when the app has none. */
    cli?: { source: "app" | "studio"; version: string | null } | null;
    /** Whether the dev server runs in a sandbox; "unavailable" waits for the person's word. */
    sandbox?: {
      state: "checking" | "sandboxed" | "unavailable" | "unsandboxed";
      reason: string | null;
    } | null;
  };
}

export const status = state<StudioStatus | null>(null);
export const connected = state(false);
export const devUrl = compute(() => status.value?.devServer.url ?? null);

// ---------------------------------------------------------------------------
// The page in the app frame, and the element picked in it
// ---------------------------------------------------------------------------
export interface PickedElement {
  tag: string;
  id: string | null;
  classes: readonly string[];
  text: string;
  selector: string;
  /** PRD-85: file:line and component id from the dev tags, when the element has them. */
  src: string | null;
  component: string | null;
  path: string;
}

export interface ListedRoute {
  path: string;
  pattern: string;
  kind: string;
  file: string;
  /** Pages and layouts: the default export's component id (PRD-85 Live tree). */
  component?: string | null;
}

export const appPath = state("/");
export const picked = state<PickedElement | null>(null);
export const routes = state<ListedRoute[]>([]);

export async function loadRoutes(): Promise<void> {
  try {
    const res = await fetch("/api/routes");
    const body = (await res.json()) as { routes?: ListedRoute[] };
    routes.value = body.routes ?? [];
  } catch {
    routes.value = [];
  }
}

// ---------------------------------------------------------------------------
// Proof: the shown page's security headers and server time, from its latest trace
// ---------------------------------------------------------------------------
export const pageTrace = compute((): Trace | null => {
  const path = appPath.value.split("?")[0] ?? "/";
  const list = traces.value;
  for (let i = list.length - 1; i >= 0; i--) {
    const trace = list[i] as Trace;
    if (trace.method === "GET" && trace.kind === "page" && Object.is(trace.path, path)) {
      return trace;
    }
  }
  return null;
});

export const pageHeaders = state<{ traceId: string; on: boolean; missing: string[] } | null>(null);

const SECURITY_HEADERS = ["content-security-policy", "x-content-type-options", "referrer-policy"];

export async function checkHeaders(trace: Trace): Promise<void> {
  if (Object.is(pageHeaders.value?.traceId, trace.id)) return;
  const details = await loadDetails(trace.id);
  if (details === null) return;
  const sent = new Set(details.response.headers.map(([name]) => name.toLowerCase()));
  if (sent.has("content-security-policy-report-only")) sent.add("content-security-policy");
  const missing = SECURITY_HEADERS.filter((name) => !sent.has(name));
  pageHeaders.value = { traceId: trace.id, on: missing.length === 0, missing };
}

// ---------------------------------------------------------------------------
// Claude
// ---------------------------------------------------------------------------
export const availability = state<ClaudeAvailability | null>(null);
export const threads = state<ThreadSummary[]>([]);
export const activeThreadId = state<string | null>(remembered("thread"));
export const activeThread = state<Thread | null>(null);
export const runningThreadId = state<string | null>(null);
export const git = state<GitInfo | null>(null);
export const sendError = state<string | null>(null);
export const draft = state("");
/** What the next message carries ahead of the prompt: a picked element or a trace. */
export const pendingContext = state<{ label: string; text: string } | null>(null);
export const sending = state(false);

export const running = compute(() => runningThreadId.value !== null);

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function post<T>(path: string, body: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await readJson<T>(res) };
}

export async function refreshClaude(force = false): Promise<void> {
  const res = await fetch(`/api/claude${force ? "?refresh=1" : ""}`);
  const body = await readJson<{
    availability: ClaudeAvailability;
    running: { threadId: string } | null;
  }>(res);
  availability.value = body.availability;
  runningThreadId.value = body.running?.threadId ?? null;
}

export async function loadThreads(): Promise<void> {
  const body = await readJson<{ threads: ThreadSummary[] }>(await fetch("/api/threads"));
  threads.value = body.threads;
  const id = activeThreadId.value;
  if (id !== null && !body.threads.some((t) => Object.is(t.id, id))) openThread(null);
  else if (id !== null) await openThread(id);
}

export async function openThread(id: string | null): Promise<void> {
  activeThreadId.value = id;
  remember("thread", id);
  sendError.value = null;
  if (id === null) {
    activeThread.value = null;
    return;
  }
  const res = await fetch(`/api/threads/${id}`);
  if (!res.ok) {
    activeThread.value = null;
    return;
  }
  activeThread.value = await readJson<Thread>(res);
}

export async function loadGit(): Promise<void> {
  git.value = await readJson<GitInfo>(await fetch("/api/git"));
}

export async function initGit(): Promise<string | null> {
  const answer = await post<{ ok: boolean; error?: string }>("/api/git/init", {});
  await loadGit();
  return answer.body.ok ? null : (answer.body.error ?? "git init failed");
}

export async function sendPrompt(): Promise<void> {
  const prompt = draft.value.trim();
  if (prompt === "" || sending.value || running.value) return;
  sending.value = true;
  sendError.value = null;
  const context = pendingContext.value;
  try {
    const answer = await post<{ ok: boolean; threadId?: string; error?: string }>(
      "/api/claude/turn",
      { threadId: activeThreadId.value, prompt, context: context?.text ?? null },
    );
    if (!answer.body.ok || answer.body.threadId === undefined) {
      sendError.value = answer.body.error ?? `Studio answered ${answer.status}`;
      return;
    }
    draft.value = "";
    pendingContext.value = null;
    runningThreadId.value = answer.body.threadId;
    if (!Object.is(activeThreadId.value, answer.body.threadId)) {
      await openThread(answer.body.threadId);
    }
  } catch (error) {
    sendError.value = error instanceof Error ? error.message : String(error);
  } finally {
    sending.value = false;
  }
}

export async function stopTurn(): Promise<void> {
  await post("/api/claude/stop", {});
}

export async function undoTurn(threadId: string, turn: number): Promise<string | null> {
  const answer = await post<{ ok: boolean; error?: string }>("/api/claude/undo", {
    threadId,
    turn,
  });
  return answer.body.ok ? null : (answer.body.error ?? "Undo failed");
}

export const history = state<CheckpointEntry[] | null>(null);

export async function loadHistory(): Promise<void> {
  const body = await readJson<{ checkpoints: CheckpointEntry[] }>(await fetch("/api/history"));
  history.value = body.checkpoints;
}

// ---------------------------------------------------------------------------
// The socket: status, threads as they stream, Claude's availability, git
// ---------------------------------------------------------------------------
type SocketMessage =
  | ({ type: "status" } & StudioStatus)
  | { type: "thread"; thread: Thread; running: string | null }
  | { type: "claude"; availability: ClaudeAvailability }
  | { type: "git"; git: GitInfo }
  | { type: "plan"; plan: PlanDoc; issues: string[] }
  | { type: "build"; build: BuildState | null }
  | { type: "settings"; settings: SettingsView }
  | { type: "preview"; preview: PreviewStatus | null };

export interface PreviewStatus {
  sha: string;
  state: string;
  url: string | null;
}

/** History's "Preview here": the dev server running one commit, as the socket reports it. */
export const preview = state<PreviewStatus | null>(null);

function upsertSummary(thread: Thread): void {
  const summary: ThreadSummary = {
    id: thread.id,
    title: thread.title,
    updatedAt: thread.updatedAt,
    turns: thread.turns.length,
  };
  const rest = threads.value.filter((t) => !Object.is(t.id, thread.id));
  threads.value = [summary, ...rest].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function onMessage(message: SocketMessage): void {
  if (message.type === "status") {
    const { type: _type, ...rest } = message;
    const before = status.value?.devServer.url ?? null;
    status.value = rest;
    if (rest.devServer.url !== null && !Object.is(before, rest.devServer.url)) void loadRoutes();
  } else if (message.type === "thread") {
    upsertSummary(message.thread);
    runningThreadId.value = message.running;
    if (Object.is(activeThreadId.value, message.thread.id)) activeThread.value = message.thread;
  } else if (message.type === "claude") {
    availability.value = message.availability;
  } else if (message.type === "git") {
    git.value = message.git;
  } else if (message.type === "plan") {
    receivePlan(message.plan, message.issues);
  } else if (message.type === "build") {
    receiveBuild(message.build);
    // A build makes the repository, branches and keeps: what the banner and History read.
    if (message.build === null || message.build.phase === "review") void loadGit();
  } else if (message.type === "settings") {
    receiveSettings(message.settings);
  } else if (message.type === "preview") {
    preview.value = message.preview;
  }
}

let retry = 500;

export function connect(): void {
  const socket = new WebSocket(
    `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
  );
  socket.addEventListener("open", () => {
    connected.value = true;
    retry = 500;
  });
  socket.addEventListener("message", (event) => {
    try {
      onMessage(JSON.parse(String(event.data)) as SocketMessage);
    } catch {
      // A message this version does not know.
    }
  });
  socket.addEventListener("close", () => {
    connected.value = false;
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 10_000);
  });
}
