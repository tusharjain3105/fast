// Client-side Studio bridge. Installs the graph collector into the engine and keeps a two-way
// WebSocket to the dev server's hub, one per app tab (PRD-85 FR2): the graph (a snapshot, then
// diffs) and the live recorder's page, action, hmr and error messages go up, batched to one
// send per frame; Studio's highlight and select come down. Dev-only: only invoked when the dev
// server injects the __FAST_DEVTOOLS__ flag, so it is never bundled into production.

import { _installDevtools } from "../reactivity/devtools-hooks";
import { createReactivityGraph, type GraphDiff } from "./graph";
import { createLiveRecorder, type LiveMessage } from "./live";
import { _noteServerFailure, _publishLocal, _setLocalGraph } from "./local-tap";

export interface BridgeOptions {
  /** Defaults to requestAnimationFrame. */
  scheduleFrame?: (cb: () => void) => void;
}

const TAB_KEY = "__fast_tab";
const TAB_ID = /^[A-Za-z0-9_-]{6,40}$/;
// What waits for the socket to open, beyond which the oldest is dropped.
const HELD_MAX = 500;

function defaultFrame(cb: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => cb());
  else setTimeout(cb, 16);
}

function readTab(): string | null {
  try {
    const saved = sessionStorage.getItem(TAB_KEY);
    return saved !== null && TAB_ID.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

function saveTab(tab: string): void {
  try {
    sessionStorage.setItem(TAB_KEY, tab);
  } catch {
    // Storage blocked: the tab gets a new id on each load, which only splits its history.
  }
}

/** This tab's id: kept in sessionStorage, so a reload stays the same tab in Studio. */
function tabId(): string {
  const saved = readTab();
  if (saved !== null) return saved;
  const made = `tab-${Math.random().toString(36).slice(2, 12).padEnd(10, "0")}`;
  saveTab(made);
  return made;
}

/** Starts the bridge; the returned function stops it (tests). */
export function startReactivityBridge(wsUrl: string, options: BridgeOptions = {}): () => void {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return () => {};
  const scheduleFrame = options.scheduleFrame ?? defaultFrame;

  let socket: WebSocket | null = null;
  let held: LiveMessage[] = [];

  function isOpen(): boolean {
    return socket !== null && socket.readyState === WebSocket.OPEN;
  }

  function deliver(batch: LiveMessage[]): void {
    // The mini studio in this page hears it whether or not Studio's socket is up.
    _publishLocal(batch);
    held.push(...batch);
    if (held.length > HELD_MAX) held = held.slice(held.length - HELD_MAX);
    if (!isOpen()) return;
    const messages = held;
    held = [];
    socket?.send(JSON.stringify({ type: "batch", messages }));
  }

  const recorder = createLiveRecorder({
    send: deliver,
    scheduleFrame,
    onServerFailure: _noteServerFailure,
  });
  // Coalesce graph changes to one flush per frame so an update storm can't starve the main
  // thread; the flushed diffs then ride in the recorder's batch for that frame.
  const graph = createReactivityGraph({ scheduleFlush: scheduleFrame });
  // Install BEFORE the app's components run so their signals register on creation.
  _installDevtools(recorder.wrapHooks(graph));
  graph.subscribe((diffs: GraphDiff[]) => recorder.enqueue({ type: "diffs", diffs }));
  // The collector forgets a node once its WeakRef target is collected; the recorder's state
  // and store nodes fill that in, so the mini studio still finds a component's signals.
  _setLocalGraph(() => {
    const snapshot = graph.snapshot();
    const known = new Set(snapshot.nodes.map((node) => node.id));
    const kept = recorder.signals().filter((node) => !known.has(node.id));
    return { nodes: [...snapshot.nodes, ...kept], edges: snapshot.edges };
  });

  const stop = (): void => {
    _setLocalGraph(null);
    recorder.stop();
    _installDevtools(null);
    socket?.close();
  };

  try {
    const url = new URL(wsUrl);
    url.searchParams.set("tab", tabId());
    socket = new WebSocket(url.toString());
  } catch {
    return stop; // Studio not reachable: instrumentation stays local, no-op.
  }

  socket.onopen = () => {
    // The snapshot reflects everything created so far, so graph diffs queued before it are
    // stale and dropped; the live messages are not in it and still go.
    held = held.filter((message) => message.type !== "diffs");
    const { nodes, edges } = graph.snapshot();
    socket?.send(JSON.stringify({ type: "snapshot", nodes, edges }));
    if (held.length > 0) deliver([]);
  };

  socket.onmessage = (event: MessageEvent) => {
    let data: unknown;
    try {
      data = JSON.parse(String(event.data));
    } catch {
      return;
    }
    const hello = data as { type?: unknown; tab?: unknown } | null;
    if (hello?.type === "hello") {
      if (typeof hello.tab === "string" && TAB_ID.test(hello.tab)) saveTab(hello.tab);
      return;
    }
    recorder.command(data);
  };

  return stop;
}
