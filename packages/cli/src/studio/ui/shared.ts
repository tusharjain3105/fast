// State and helpers every Studio view shares. Module-level signals, because a
// signal passed through a JSX prop arrives read-only (see PRODUCT.md).

import { compute, state, withTracking } from "@fast/core";
import { live } from "@fast/core/client";

import type { Trace } from "./types";

export { ago, bytes, curlFor, ms } from "./format";
export type { SpanKind, Trace, TraceSpan } from "./types";

/**
 * A reactive region that rebuilds when what `read` returns changes, and only then.
 *
 * `build` runs untracked. A subtree reads its own signals while it is built (a
 * checkbox's label reads `checked`); tracked, those reads would make the region
 * rebuild on every click and reset the subtree's state. The subtree's own
 * bindings still update it.
 */
export function view<T>(
  read: () => T,
  build: (value: T) => Node | Node[] | null,
): ReturnType<typeof compute<Node | Node[] | null>> {
  return compute(() => {
    const value = read();
    return withTracking(null, () => build(value));
  });
}

export type View = "requests" | "speed" | "playground" | "signals" | "database" | "flows" | "mail";

const root = typeof document !== "undefined" ? document.getElementById("studio-root") : null;
export const mountPath = root?.getAttribute("data-mount-path") ?? "/__studio";
export const routesDir = root?.getAttribute("data-routes-dir") ?? "routes";
// Views the server offers only when the app has what they show (PRD-151: flows).
const optionalViews = new Set((root?.getAttribute("data-views") ?? "").split(","));

export const VIEWS: { id: View; label: string }[] = [
  { id: "requests", label: "Requests" },
  { id: "speed", label: "Speed" },
  { id: "playground", label: "Playground" },
  { id: "signals", label: "Signals" },
  { id: "database", label: "Database" },
  ...(optionalViews.has("flows") ? [{ id: "flows" as const, label: "Flows" }] : []),
  ...(optionalViews.has("mail") ? [{ id: "mail" as const, label: "Mail" }] : []),
];

// ---------------------------------------------------------------------------
// View routing: the hash, so a reload and the back button keep the view.
// ---------------------------------------------------------------------------
function viewFromHash(): View {
  const id = location.hash.replace(/^#\/?/, "").split("/")[0];
  return VIEWS.some((v) => v.id === id) ? (id as View) : "requests";
}

// "#/requests/<trace id>" opens Requests on that trace: the mini studio's links (PRD-85).
function traceFromHash(): string | null {
  const [view, id] = location.hash.replace(/^#\/?/, "").split("/");
  if (view !== "requests" || id === undefined || id === "") return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return null;
  }
}

export const activeView = state<View>(viewFromHash());
window.addEventListener("hashchange", () => {
  activeView.value = viewFromHash();
  const id = traceFromHash();
  if (id !== null) selectedTraceId.value = id;
});

export function viewHref(view: View): string {
  return `#/${view}`;
}

// A trace to open in Requests, set by Speed and Playground before navigating.
export const selectedTraceId = state<string | null>(traceFromHash());

export function openTrace(id: string): void {
  selectedTraceId.value = id;
  location.hash = viewHref("requests");
}

// ---------------------------------------------------------------------------
// Theme: light by default, dark from the OS until the toggle picks one.
// ---------------------------------------------------------------------------
const THEME_KEY = "fast-studio-theme";

function systemDark(): boolean {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function storedTheme(): "light" | "dark" | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

export const theme = state<"light" | "dark">(storedTheme() ?? (systemDark() ? "dark" : "light"));

// With no stored choice the OS decides, so follow it when it changes.
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  if (storedTheme() === null) theme.value = e.matches ? "dark" : "light";
});

export function toggleTheme(): void {
  const next = theme.value === "dark" ? "light" : "dark";
  // Before the signal, so anything redrawing on the change reads the new tokens.
  document.documentElement.dataset.theme = next;
  theme.value = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Private windows refuse storage; the choice still holds for this tab.
  }
}

// Canvas drawing needs the resolved colour, not the custom property.
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

// ---------------------------------------------------------------------------
// Live traces: one snapshot, then the stream. Every view reads this one list.
// ---------------------------------------------------------------------------
const TRACE_LIMIT = 500;

export const traces = state<Trace[]>([]);

function addTraces(incoming: Trace[]): void {
  const known = new Set(traces.value.map((t) => t.id));
  const fresh = incoming.filter((t) => !known.has(t.id));
  if (fresh.length === 0) return;
  traces.value = [...traces.value, ...fresh].slice(-TRACE_LIMIT);
}

export const traceStream = live(`${mountPath}/trace-events`);
traceStream.on("message", (trace) => addTraces([trace as Trace]));

function loadTraceSnapshot(): void {
  void getJson<Trace[]>("/api/traces")
    .then(addTraces)
    .catch(() => undefined);
}

loadTraceSnapshot();
// Each time the stream connects again, catch up on what it missed meanwhile: under fast studio
// the dev server may have come up, or restarted, in between.
traceStream.state.subscribe((connection) => {
  if (connection === "open") loadTraceSnapshot();
});

export const connected = compute(() => traceStream.connected.value);

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${mountPath}${path}`);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return (await res.json()) as T;
}

export async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${mountPath}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function statusTone(status: number): string {
  if (status >= 500) return "ink-err";
  if (status >= 400 || (status >= 300 && status < 400)) return "ink-warn";
  return "ink-ok";
}

export function statusPillTone(status: number): string {
  if (status >= 500) return "tone-err";
  if (status >= 400) return "tone-warn";
  return "tone-ok";
}

/** What a trace is, in the words a list row uses: "GET /todos", "rpc addTodo". */
export function traceLabel(trace: Trace): string {
  if (trace.kind === "rpc" && typeof trace.attrs.fn === "string") {
    return `rpc ${trace.attrs.fn.slice(trace.attrs.fn.lastIndexOf("#") + 1)}`;
  }
  return `${trace.method} ${trace.path}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
