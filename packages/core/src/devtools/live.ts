// Dev only (PRD-85 FR2): what a dev page tells Studio about itself. The `page` it loaded, each
// user event that changed something (`action`: the event, the rpc and navigation calls it made
// with their trace ids, the signals it wrote and the DOM it patched), hot updates (`hmr`) and
// failed server calls (`error`). Everything is queued and sent at most once per frame.
//
// Imported only by the bridge, which the dev server loads when Studio is on, so none of it
// reaches a build. It observes from the outside (fetch, console.warn, a MutationObserver and
// the devtools hooks) rather than adding hooks to the rpc client, router or DOM engine.

import type { DevtoolsHooks, NodeType } from "../reactivity/devtools-hooks";
import { matchRoute } from "../router/routes";
import type { GraphDiff, GraphNode } from "./graph";
import { _setMarkMutationGuard, markLiveTarget, parseLiveCommand } from "./highlight";
import { watchHistory } from "./history-watch";

export interface PageMessage {
  type: "page";
  /** False for the document load, true for a client navigation (which has no timings). */
  navigation: boolean;
  /** Epoch milliseconds. */
  at: number;
  path: string;
  /** The route pattern and render mode the dev server rendered, from the fast-trace meta tag. */
  route: string | null;
  mode: string | null;
  /** PRD-160: declared, auto, or resolving (served ssr until the dev server resolves it). */
  modeSource?: string | null;
  /** The trace of the request that served the document. */
  trace: string | null;
  timings: { firstPaint: number | null; hydrate: number | null; jsBytes: number | null };
  /** Hydration mismatch warnings, as printed. */
  mismatches: string[];
}

export interface LiveCall {
  kind: "rpc" | "nav";
  /** The server function id, or the page path a navigation fetched. */
  name: string;
  /** Milliseconds from the start of the action. */
  at: number;
  ms: number | null;
  status: number | null;
  trace: string | null;
}

export interface LiveWrite {
  id: string;
  name: string | null;
  component: string | null;
  old: unknown;
  new: unknown;
  at: number;
}

export interface LivePatchNode {
  src: string;
  component: string | null;
  at: number;
}

export interface ActionMessage {
  type: "action";
  /** Counts up per document. */
  id: number;
  at: number;
  /** How long the action stayed open, from the event to its last effect. */
  ms: number;
  event: { type: string; tag: string; src: string | null; component: string | null };
  calls: LiveCall[];
  writes: LiveWrite[];
  patches: { count: number; nodes: LivePatchNode[] };
}

export interface HmrMessage {
  type: "hmr";
  at: number;
  modules: string[];
  swapped: number;
  kept: number;
}

export interface ErrorMessage {
  type: "error";
  at: number;
  kind: "rpc" | "nav";
  name: string;
  /** 0 when the request never got an answer. */
  status: number;
  trace: string | null;
  message: string | null;
}

/** What the hub files under a tab. */
export type TabMessage = PageMessage | ActionMessage | HmrMessage | ErrorMessage;

/** The signal graph's diffs ride in the same per-frame batch. */
export type LiveMessage = TabMessage | { type: "diffs"; diffs: GraphDiff[] };

export interface LiveRecorderOptions {
  /** Called at most once per frame, with everything queued since the last call. */
  send(batch: LiveMessage[]): void;
  scheduleFrame?(cb: () => void): void;
  /**
   * Called the moment a server call fails (5xx or no answer), before its caller reads it, with
   * the error message its body carries once read.
   */
  onServerFailure?(message: Promise<string | null>): void;
}

export interface LiveRecorder {
  /** The devtools hooks to install: `inner`'s, plus the signal writes an action records. */
  wrapHooks(inner: DevtoolsHooks): DevtoolsHooks;
  enqueue(message: LiveMessage): void;
  /** A `highlight` or `select` from Studio; anything else is ignored. */
  command(data: unknown): void;
  /**
   * The state and store nodes it remembers, with their current values. Held strongly, unlike
   * the graph collector's, so the mini studio can still list a component's signals later.
   */
  signals(): GraphNode[];
  stop(): void;
}

// Mirrors of the rpc endpoint and the trace header: both live in server modules, which a
// browser module should not import.
const RPC_PATH = "/__fast/rpc";
const NAV_PREFIXES = ["/__fast/nav", "/__fast/data"];
const TRACE_HEADER = "X-Fast-Trace";
// Set by the dev server beside the trace id when Studio is on.
const ROUTE_HEADER = "X-Fast-Route";
const MODE_HEADER = "X-Fast-Render-Mode";
const MODE_SOURCE_HEADER = "X-Fast-Render-Mode-Source";
const MISMATCH_PREFIX = "[fast] hydration mismatch";

const ACTION_EVENTS = ["click", "input", "change", "submit", "keydown"] as const;
// Two frames with nothing pending and nothing new close an action: a response's body and
// the writes its callers make land in microtasks between them.
const QUIET_FRAMES = 2;
const ACTION_MAX_MS = 10_000;
const PAGE_FALLBACK_MS = 5_000;
const CALLS_MAX = 50;
const WRITES_MAX = 100;
const PATCH_NODES_MAX = 50;
const MISMATCHES_MAX = 20;
const NAV_REQUESTS_KEPT = 10;
// A navigation's request may start before the URL changes (a hover prefetch, or the router
// fetching first): one started this long before still counts as the navigation's.
const NAV_LOOKBEHIND_MS = 10_000;
const REMEMBERED_MAX = 5_000;
const TEXT_MAX = 300;
const PREVIEW_DEPTH = 3;
const PREVIEW_ITEMS = 20;

const WRITTEN_TYPES: ReadonlySet<NodeType> = new Set(["state", "store"]);

interface OpenAction {
  message: ActionMessage;
  start: number;
  pending: number;
  quiet: number;
  sources: Set<string>;
}

/** A navigation or loader-data request, kept to name the page a client navigation shows. */
interface NavRequest {
  path: string;
  started: number;
  settled: boolean;
  trace: string | null;
  route: string | null;
  mode: string | null;
  modeSource: string | null;
}

interface Remembered {
  type: NodeType;
  name: string | null;
  component: string | null;
  peek: () => unknown;
  last: unknown;
}

/** What the bridge sends of a long string: the first TEXT_MAX characters and an ellipsis. */
export function clampText(value: string): string {
  return value.length > TEXT_MAX ? `${value.slice(0, TEXT_MAX)}…` : value;
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/** A value as plain, bounded JSON, so a write never sends a whole store or a DOM node. */
function preview(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "string") return clampText(value);
  if (value === undefined) return "[undefined]";
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "function") return "[function]";
  if (typeof value === "symbol") return value.toString();
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? "[Invalid Date]" : value.toISOString();
  if (typeof Node !== "undefined" && value instanceof Node)
    return `[${value.nodeName.toLowerCase()}]`;
  if (Array.isArray(value)) {
    if (depth >= PREVIEW_DEPTH) return `[Array(${value.length})]`;
    const items = value.slice(0, PREVIEW_ITEMS).map((item) => preview(item, depth + 1));
    if (value.length > PREVIEW_ITEMS) items.push(`… ${value.length - PREVIEW_ITEMS} more`);
    return items;
  }
  if (depth >= PREVIEW_DEPTH) return "[Object]";
  const out: Record<string, unknown> = {};
  const keys = Object.keys(value as object);
  for (const key of keys.slice(0, PREVIEW_ITEMS)) {
    out[key] = preview(Reflect.get(value as object, key), depth + 1);
  }
  if (keys.length > PREVIEW_ITEMS) out["…"] = `${keys.length - PREVIEW_ITEMS} more`;
  return out;
}

function elementOf(target: EventTarget | Node | null): Element | null {
  if (target === null || typeof Node === "undefined" || !(target instanceof Node)) return null;
  return target.nodeType === 1 ? (target as Element) : target.parentElement;
}

function closestAttribute(element: Element | null, name: string): string | null {
  return element?.closest(`[${name}]`)?.getAttribute(name) ?? null;
}

/** The rpc or navigation call a fetch is, or null for any other request. */
function classifyFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): { kind: "rpc" | "nav"; name: string } | null {
  const raw =
    typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
  let path: string;
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    path = raw;
  } else {
    try {
      const url = new URL(raw);
      if (!Object.is(url.origin, location.origin)) return null;
      path = `${url.pathname}${url.search}`;
    } catch {
      return null;
    }
  }
  const pathname = path.split(/[?#]/)[0] ?? "";
  if (Object.is(pathname, RPC_PATH)) {
    let name = "rpc";
    try {
      const id = (JSON.parse(String(init?.body ?? "")) as { id?: unknown }).id;
      if (typeof id === "string") name = clampText(id);
    } catch {
      // A body that is not the rpc client's JSON: still an rpc call, just unnamed.
    }
    return { kind: "rpc", name };
  }
  for (const prefix of NAV_PREFIXES) {
    if (!path.startsWith(`${prefix}/`)) continue;
    return { kind: "nav", name: clampText(path.slice(prefix.length)) };
  }
  return null;
}

function firstPaint(): number | null {
  const entries = globalThis.performance?.getEntriesByType?.("paint") ?? [];
  const paint =
    entries.find((entry) => entry.name === "first-contentful-paint") ??
    entries.find((entry) => entry.name === "first-paint");
  return paint === undefined ? null : round(paint.startTime);
}

/** Bytes of script the page loaded, as the browser counted them. */
function scriptBytes(): number | null {
  const entries = (globalThis.performance?.getEntriesByType?.("resource") ??
    []) as PerformanceResourceTiming[];
  let total = 0;
  let seen = false;
  for (const entry of entries) {
    const script = entry.initiatorType === "script" || /\.(m?js|jsx?|tsx?)(\?|$)/.test(entry.name);
    if (!script) continue;
    seen = true;
    total += entry.encodedBodySize || entry.transferSize || entry.decodedBodySize || 0;
  }
  return seen ? total : null;
}

function currentPath(): string {
  return `${location.pathname}${location.search}`;
}

function defaultFrame(cb: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => cb());
  else setTimeout(cb, 16);
}

export function createLiveRecorder(options: LiveRecorderOptions): LiveRecorder {
  const scheduleFrame = options.scheduleFrame ?? defaultFrame;
  const now = (): number => performance.now();
  const outbox: LiveMessage[] = [];
  const cleanups: (() => void)[] = [];
  const remembered = new Map<string, Remembered>();
  const mismatches: string[] = [];
  let frameQueued = false;
  let stopped = false;
  let current: OpenAction | null = null;
  let actionCount = 0;
  let pageSent = false;
  const navRequests: NavRequest[] = [];
  let shownPath = currentPath();
  let pendingNav: { path: string; since: number; frames: number } | null = null;

  function requestFrame(): void {
    if (frameQueued || stopped) return;
    frameQueued = true;
    scheduleFrame(onFrame);
  }

  function enqueue(message: LiveMessage): void {
    if (stopped) return;
    outbox.push(message);
    requestFrame();
  }

  function offset(action: OpenAction): number {
    return round(now() - action.start);
  }

  function touch(action: OpenAction): void {
    action.quiet = 0;
    requestFrame();
  }

  function close(action: OpenAction): void {
    if (Object.is(current, action)) current = null;
    const { message } = action;
    message.ms = offset(action);
    const changed =
      message.writes.length > 0 || message.calls.length > 0 || message.patches.count > 0;
    if (changed) enqueue(message);
  }

  function onFrame(): void {
    frameQueued = false;
    if (stopped) return;
    takePatches(observer?.takeRecords() ?? []);
    resolveNavigation();
    const action = current;
    if (action !== null) {
      if (action.pending === 0) action.quiet++;
      const done = action.quiet >= QUIET_FRAMES || now() - action.start > ACTION_MAX_MS;
      if (done) close(action);
      else requestFrame();
    }
    if (outbox.length > 0) options.send(outbox.splice(0));
  }

  // --- actions ---------------------------------------------------------------

  function onEvent(event: Event): void {
    // An Alt-click is `fast studio`'s element pick, not the app's.
    if (event.type === "click" && (event as MouseEvent).altKey) return;
    // Fast's own dev UI (the mini studio, the overlays) is not the app: its clicks and keys
    // must not close the action the app is in the middle of.
    if (elementOf(event.target)?.closest('[id^="__fast"]')) return;
    // DOM changed before this event belongs to whatever was open then, not to this event.
    takePatches(observer?.takeRecords() ?? []);
    if (current !== null) close(current);
    const element = elementOf(event.target);
    current = {
      message: {
        type: "action",
        id: ++actionCount,
        at: Date.now(),
        ms: 0,
        event: {
          type: event.type,
          tag: element?.tagName.toLowerCase() ?? "document",
          src: closestAttribute(element, "data-fast-src"),
          component: closestAttribute(element, "data-fast-c"),
        },
        calls: [],
        writes: [],
        patches: { count: 0, nodes: [] },
      },
      start: now(),
      pending: 0,
      quiet: 0,
      sources: new Set(),
    };
    requestFrame();
  }

  for (const type of ACTION_EVENTS) {
    window.addEventListener(type, onEvent, true);
    cleanups.push(() => window.removeEventListener(type, onEvent, true));
  }

  // --- signal writes ---------------------------------------------------------

  function remember(node: Parameters<DevtoolsHooks["register"]>[0]): void {
    if (!WRITTEN_TYPES.has(node.type)) return;
    // Oldest first out: a long session's discarded rows must not keep their signals alive.
    if (remembered.size >= REMEMBERED_MAX) {
      const oldest = remembered.keys().next().value;
      if (oldest !== undefined) remembered.delete(oldest);
    }
    remembered.set(node.id, {
      type: node.type,
      name: node.name ?? null,
      component: node.component ?? null,
      peek: node.peek,
      last: preview(node.peek()),
    });
  }

  function noteWrite(id: string): void {
    const entry = remembered.get(id);
    if (entry === undefined) return;
    const next = preview(entry.peek());
    const old = entry.last;
    entry.last = next;
    const action = current;
    if (action === null || action.message.writes.length >= WRITES_MAX) return;
    action.message.writes.push({
      id,
      name: entry.name,
      component: entry.component,
      old,
      new: next,
      at: offset(action),
    });
    touch(action);
  }

  function wrapHooks(inner: DevtoolsHooks): DevtoolsHooks {
    return {
      register(node) {
        inner.register(node);
        remember(node);
      },
      recordEdge: (producerId, consumerId) => inner.recordEdge(producerId, consumerId),
      clearEdges: (consumerId) => inner.clearEdges(consumerId),
      recordChange(id) {
        inner.recordChange(id);
        noteWrite(id);
      },
      release(id) {
        inner.release(id);
        remembered.delete(id);
      },
    };
  }

  // --- DOM patches -----------------------------------------------------------

  function takePatches(records: MutationRecord[]): void {
    const action = current;
    if (action === null) return;
    for (const record of records) {
      const element = elementOf(record.target);
      // Fast's own dev UI (the launcher, the overlays) is not the app's DOM.
      if (element?.closest('[id^="__fast"]')) continue;
      action.message.patches.count++;
      const holder = element?.closest("[data-fast-src]") ?? null;
      const src = holder?.getAttribute("data-fast-src") ?? null;
      if (src === null || action.sources.has(src)) continue;
      action.sources.add(src);
      if (action.message.patches.nodes.length >= PATCH_NODES_MAX) continue;
      action.message.patches.nodes.push({
        src,
        component: closestAttribute(holder, "data-fast-c"),
        at: offset(action),
      });
    }
    if (records.length > 0) touch(action);
  }

  const observer =
    typeof MutationObserver === "undefined" ? null : new MutationObserver(takePatches);
  observer?.observe(document.body ?? document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  cleanups.push(() => observer?.disconnect());
  // Studio's own outlines are not patches: records before them count, theirs are dropped.
  _setMarkMutationGuard((mutate) => {
    takePatches(observer?.takeRecords() ?? []);
    mutate();
    observer?.takeRecords();
  });
  cleanups.push(() => _setMarkMutationGuard(null));

  // --- rpc and navigation calls ---------------------------------------------

  async function errorMessage(response: Response | null, failure: unknown): Promise<string | null> {
    if (response === null) return failure instanceof Error ? clampText(failure.message) : null;
    try {
      const body = (await response.json()) as { error?: unknown };
      return typeof body.error === "string" ? clampText(body.error) : null;
    } catch {
      return null;
    }
  }

  function observeCall(
    call: { kind: "rpc" | "nav"; name: string },
    pending: Promise<Response>,
  ): void {
    const action = current;
    const started = now();
    const entry: LiveCall = {
      ...call,
      at: action === null ? 0 : offset(action),
      ms: null,
      status: null,
      trace: null,
    };
    if (action !== null && action.message.calls.length < CALLS_MAX) {
      action.message.calls.push(entry);
      action.pending++;
      touch(action);
    }
    const nav: NavRequest | null =
      call.kind === "nav"
        ? {
            path: call.name,
            started,
            settled: false,
            trace: null,
            route: null,
            mode: null,
            modeSource: null,
          }
        : null;
    if (nav !== null) {
      navRequests.push(nav);
      if (navRequests.length > NAV_REQUESTS_KEPT) navRequests.shift();
    }
    const settle = (response: Response | null, failure: unknown): void => {
      entry.ms = round(now() - started);
      entry.status = response?.status ?? 0;
      entry.trace = response?.headers.get(TRACE_HEADER) ?? null;
      if (nav !== null) {
        nav.settled = true;
        nav.trace = entry.trace;
        nav.route = response?.headers.get(ROUTE_HEADER) ?? null;
        nav.mode = response?.headers.get(MODE_HEADER) ?? null;
        nav.modeSource = response?.headers.get(MODE_SOURCE_HEADER) ?? null;
        if (pendingNav !== null) requestFrame();
      }
      if (action !== null) {
        action.pending = Math.max(0, action.pending - 1);
        touch(action);
      }
      if (response !== null && response.status < 400) return;
      // Cloned now, before the caller reads the body.
      const read = errorMessage(response?.clone() ?? null, failure);
      if (response === null || response.status >= 500) options.onServerFailure?.(read);
      void read.then((message) => {
        enqueue({
          type: "error",
          at: Date.now(),
          kind: entry.kind,
          name: entry.name,
          status: entry.status ?? 0,
          trace: entry.trace,
          message,
        });
      });
    };
    pending.then(
      (response) => settle(response, null),
      (failure: unknown) => settle(null, failure),
    );
  }

  const nativeFetch = globalThis.fetch;
  if (typeof nativeFetch === "function") {
    const observedFetch = function observedFetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const pending = nativeFetch.call(globalThis, input, init);
      const call = classifyFetch(input, init);
      if (call !== null && !stopped) observeCall(call, pending);
      return pending;
    } as typeof fetch;
    globalThis.fetch = observedFetch;
    cleanups.push(() => {
      if (Object.is(globalThis.fetch, observedFetch)) globalThis.fetch = nativeFetch;
    });
  }

  // --- page --------------------------------------------------------------------

  const nativeWarn = console.warn;
  const observedWarn = function observedWarn(...args: unknown[]): void {
    const first = args[0];
    if (
      typeof first === "string" &&
      first.startsWith(MISMATCH_PREFIX) &&
      mismatches.length < MISMATCHES_MAX
    ) {
      mismatches.push(clampText(first));
    }
    nativeWarn.apply(console, args);
  };
  console.warn = observedWarn;
  cleanups.push(() => {
    if (Object.is(console.warn, observedWarn)) console.warn = nativeWarn;
  });

  function sendPage(hydrate: number | null): void {
    if (pageSent) return;
    pageSent = true;
    const meta = document.querySelector('meta[name="fast-trace"]');
    enqueue({
      type: "page",
      navigation: false,
      at: Date.now(),
      path: currentPath(),
      route: meta?.getAttribute("data-route") ?? null,
      mode: meta?.getAttribute("data-mode") ?? null,
      modeSource: meta?.getAttribute("data-mode-source") ?? null,
      trace: meta?.getAttribute("content") ?? null,
      timings: { firstPaint: firstPaint(), hydrate, jsBytes: scriptBytes() },
      mismatches: mismatches.slice(),
    });
  }

  // --- page on client navigation --------------------------------------------------

  function onPathChange(): void {
    const path = currentPath();
    if (Object.is(path, shownPath)) return;
    shownPath = path;
    pendingNav = { path, since: now(), frames: 0 };
    requestFrame();
  }

  function navRequestFor(path: string, since: number): NavRequest | null {
    const pathname = path.split(/[?#]/)[0];
    let byPathname: NavRequest | null = null;
    for (let i = navRequests.length - 1; i >= 0; i--) {
      const request = navRequests[i] as NavRequest;
      if (request.started < since - NAV_LOOKBEHIND_MS) break;
      if (Object.is(request.path, path)) return request;
      if (byPathname === null && Object.is(request.path.split(/[?#]/)[0], pathname)) {
        byPathname = request;
      }
    }
    return byPathname;
  }

  /** Sends the page a navigation shows once its request settles, or when it made none. */
  function resolveNavigation(): void {
    const nav = pendingNav;
    if (nav === null) return;
    nav.frames++;
    const request = navRequestFor(nav.path, nav.since);
    const waiting =
      request === null
        ? nav.frames < QUIET_FRAMES
        : !request.settled && now() - nav.since < ACTION_MAX_MS;
    if (waiting) {
      requestFrame();
      return;
    }
    pendingNav = null;
    enqueue({
      type: "page",
      navigation: true,
      at: Date.now(),
      path: nav.path,
      route: request?.route ?? matchRoute(nav.path.split(/[?#]/)[0] ?? "/")?.route.path ?? null,
      mode: request?.mode ?? null,
      modeSource: request?.modeSource ?? null,
      trace: request?.trace ?? null,
      // Paint, hydration and script size belong to a document load, not a navigation.
      timings: { firstPaint: null, hydrate: null, jsBytes: null },
      mismatches: [],
    });
  }

  cleanups.push(watchHistory(onPathChange));

  // The dev boot script measures hydration (or the client mount) and announces it.
  const onHydrated = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail;
    sendPage(typeof detail === "number" && Number.isFinite(detail) ? round(detail) : null);
  };
  window.addEventListener("fast:hydrated", onHydrated);
  cleanups.push(() => window.removeEventListener("fast:hydrated", onHydrated));
  // A page whose route never loaded still says what it is.
  const fallback = setTimeout(() => sendPage(null), PAGE_FALLBACK_MS);
  cleanups.push(() => clearTimeout(fallback));

  // --- hot updates ----------------------------------------------------------------

  const onHmr = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail as Record<string, unknown> | null;
    if (typeof detail !== "object" || detail === null) return;
    const modules = Array.isArray(detail.modules) ? detail.modules : [];
    enqueue({
      type: "hmr",
      at: Date.now(),
      modules: modules
        .filter((m): m is string => typeof m === "string")
        .slice(0, CALLS_MAX)
        .map(clampText),
      swapped: typeof detail.swapped === "number" ? detail.swapped : 0,
      kept: typeof detail.kept === "number" ? detail.kept : 0,
    });
  };
  window.addEventListener("fast:hmr", onHmr);
  cleanups.push(() => window.removeEventListener("fast:hmr", onHmr));

  return {
    wrapHooks,
    enqueue,
    command(data: unknown): void {
      const command = parseLiveCommand(data);
      if (command !== null) markLiveTarget(command.kind, command.target);
    },
    signals(): GraphNode[] {
      return [...remembered].map(([id, entry]) => {
        const node: GraphNode = { id, type: entry.type, value: preview(entry.peek()) };
        if (entry.name !== null) node.name = entry.name;
        if (entry.component !== null) node.component = entry.component;
        return node;
      });
    },
    stop(): void {
      stopped = true;
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
  };
}
