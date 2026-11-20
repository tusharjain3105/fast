// PRD-85 task 4: the Live view's state. The frame's tree arrives over postMessage (app-area.tsx
// hands it here); the app tabs' actions come from the dev server's live hub, read through
// Studio's proxy as a snapshot and then its event stream.

import { compute, matchPath, state } from "@fast/core";
import { live } from "@fast/core/client";

import type { LiveSnapshot, LiveTab } from "../../live";
import { getJson, mountPath, type Trace, traces } from "../shared";
import { type FrameMode, type FrameTree, liveCommand, modeCommand } from "./frame-message";
import { buildLiveTree, findNode, type LiveNode } from "./live-model";
import { routes } from "./state";

// ---------------------------------------------------------------------------
// The frame
// ---------------------------------------------------------------------------

let sendToFrame: (message: Record<string, unknown>) => void = () => {};

/** app-area.tsx: how to post to the framed app, at the origin it was loaded from. */
export function registerFrameSender(send: (message: Record<string, unknown>) => void): void {
  sendToFrame = send;
}

export const frameTree = state<FrameTree | null>(null);
export const liveMode = state<FrameMode>("off");

export function setLiveMode(mode: FrameMode): void {
  liveMode.value = mode;
  sendToFrame(modeCommand(mode));
}

/** A new document in the frame starts with no mode and no tree: tell it the mode, ask the tree. */
export function onFrameLocation(): void {
  sendToFrame(modeCommand(liveMode.value));
  sendToFrame({ type: "tree-request" });
}

export function requestTree(): void {
  sendToFrame({ type: "tree-request" });
}

export function highlightInFrame(component: string | null): void {
  const command = liveCommand("highlight", component === null ? null : { component });
  if (command !== null) sendToFrame(command);
}

function selectInFrame(component: string | null): void {
  const command = liveCommand("select", component === null ? null : { component });
  if (command !== null) sendToFrame(command);
}

// ---------------------------------------------------------------------------
// The tree and the selection
// ---------------------------------------------------------------------------

export function pageFileFor(path: string): string | null {
  const bare = path.split("?")[0] ?? "/";
  const pages = routes.value.filter((route) => Object.is(route.kind, "page"));
  const exact = pages.find((route) => Object.is(route.pattern, bare));
  if (exact !== undefined) return exact.file;
  return pages.find((route) => matchPath(route.pattern, bare) !== null)?.file ?? null;
}

export const liveTree = compute((): LiveNode[] => {
  const tree = frameTree.value;
  if (tree === null) return [];
  // State hands out a read-only view; the model only reads it.
  return buildLiveTree(tree as unknown as FrameTree, pageFileFor(tree.path), routes.value);
});

/** The selected tree node's key or component id. */
export const selectedKey = state<string | null>(null);

export const selectedNode = compute((): LiveNode | null => {
  const key = selectedKey.value;
  return key === null ? null : findNode(liveTree.value, key);
});

/** From the tree: outline it in the app too. */
export function selectNode(node: LiveNode): void {
  selectedKey.value = node.component ?? node.key;
  selectInFrame(node.component);
}

/** From the frame (a click in X-ray or an Alt-click): the instance, else the file's holder. */
export function selectFromFrame(component: string | null, src: string | null): void {
  if (component !== null && findNode(liveTree.value, component) !== null) {
    selectedKey.value = component;
    return;
  }
  const file = src?.replace(/:\d+(:\d+)?$/, "") ?? null;
  const holder = file === null ? null : findHolder(liveTree.value, file);
  selectedKey.value = holder?.key ?? component;
}

function findHolder(nodes: readonly LiveNode[], file: string): LiveNode | null {
  for (const node of nodes) {
    if (node.kind !== "component" && Object.is(node.file, file)) return node;
    const inner = findHolder(node.children, file);
    if (inner !== null) return inner;
  }
  return null;
}

export function clearSelection(): void {
  selectedKey.value = null;
  selectInFrame(null);
  sendToFrame({ type: "clear-pick" });
}

// ---------------------------------------------------------------------------
// The app tabs, from the dev server's live hub
// ---------------------------------------------------------------------------

export const liveSnapshot = state<LiveSnapshot>({ connected: 0, tabs: [] });

/** The snapshot as plain data: state hands out a read-only view. */
function snapshotNow(): LiveSnapshot {
  return liveSnapshot.value as unknown as LiveSnapshot;
}

async function loadLive(): Promise<void> {
  try {
    liveSnapshot.value = await getJson<LiveSnapshot>("/api/live");
  } catch {
    // The dev server is not up yet: the stream reconnecting brings it.
  }
}

const ACTIONS_KEPT = 200;

type LiveEvent =
  | { type: "connect" | "disconnect"; tab: string }
  | { type: "message"; tab: string; message: { type: string } & Record<string, unknown> };

function onLiveEvent(event: LiveEvent): void {
  if (event.type !== "message") {
    void loadLive();
    return;
  }
  const tabs = snapshotNow().tabs;
  const tab = tabs.find((t) => Object.is(t.id, event.tab));
  if (tab === undefined) {
    void loadLive();
    return;
  }
  const next: LiveTab = { ...tab };
  const message = event.message as unknown;
  if (event.message.type === "action") {
    next.actions = [...tab.actions, message as LiveTab["actions"][number]].slice(-ACTIONS_KEPT);
  } else if (event.message.type === "page") {
    next.page = message as LiveTab["page"];
  } else if (event.message.type === "error") {
    next.errors = [...tab.errors, message as LiveTab["errors"][number]].slice(-50);
  } else {
    return;
  }
  liveSnapshot.value = {
    ...snapshotNow(),
    tabs: tabs.map((t) => (Object.is(t.id, tab.id) ? next : t)),
  };
}

const liveStream = live(`${mountPath}/live-events`);
liveStream.on("message", (data) => onLiveEvent(data as LiveEvent));
liveStream.state.subscribe((connection) => {
  if (connection === "open") void loadLive();
});
void loadLive();

export const connectedTabs = compute(() => liveSnapshot.value.connected);

/** The framed app's tab: the one the frame names, else the newest connected one. */
export const frameTab = compute((): LiveTab | null => {
  const tabs = snapshotNow().tabs;
  const id = frameTree.value?.tab ?? null;
  const named = id === null ? undefined : tabs.find((tab) => Object.is(tab.id, id));
  if (named !== undefined) return named;
  const open = tabs.filter((tab) => tab.connected).sort((a, b) => b.connectedAt - a.connectedAt);
  return open[0] ?? null;
});

export const frameActions = compute(() => frameTab.value?.actions ?? []);

export const traceMap = compute(
  (): ReadonlyMap<string, Trace> => new Map(traces.value.map((trace) => [trace.id, trace])),
);

/** The action picked on the strip. */
export const selectedAction = state<number | null>(null);

/** The strip's clock: the last 10 seconds move on even when nothing happens. */
export const now = state(Date.now());
setInterval(() => (now.value = Date.now()), 1_000);
