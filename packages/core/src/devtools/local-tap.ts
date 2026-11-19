// Dev only (PRD-85 FR3): what the bridge records, handed to the mini studio in the same page,
// so the overlay needs no socket of its own. The bridge publishes each frame's batch here and
// lends its graph; the mini studio subscribes. Either may load first: a late subscriber is
// given what came before it.

import type { GraphSnapshot } from "./graph";
import type { LiveMessage, TabMessage } from "./live";

type Listener = (message: TabMessage) => void;

// Enough for the page message and the last few actions, errors and hot updates.
const HISTORY_MAX = 50;
// A rejection this long after a failed server call is taken to be that call's.
const FAILURE_WINDOW_MS = 5_000;

const listeners = new Set<Listener>();
let history: TabMessage[] = [];
let readGraph: (() => GraphSnapshot) | null = null;
let failures: number[] = [];

/** The bridge: one frame's batch. Graph diffs stay with the socket; the graph is read on demand. */
export function _publishLocal(batch: readonly LiveMessage[]): void {
  for (const message of batch) {
    if (message.type === "diffs") continue;
    history.push(message);
    if (history.length > HISTORY_MAX) history = history.slice(history.length - HISTORY_MAX);
    for (const listener of listeners) listener(message);
  }
}

/** The bridge lends its graph collector, or takes it back with null. */
export function _setLocalGraph(read: (() => GraphSnapshot) | null): void {
  readGraph = read;
}

/** The bridge: a server call just failed (5xx or no answer), before its caller hears of it. */
export function _noteServerFailure(): void {
  failures.push(Date.now());
}

/** Every message so far, then each one as it comes. */
export function subscribeLocal(listener: Listener): () => void {
  for (const message of history) listener(message);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The page's signal graph, or null when no bridge runs in this page. */
export function localGraph(): GraphSnapshot | null {
  return readGraph === null ? null : readGraph();
}

/** True once per server call that failed in the last few seconds. */
export function takeServerFailure(): boolean {
  const since = Date.now() - FAILURE_WINDOW_MS;
  failures = failures.filter((at) => at >= since);
  return failures.shift() !== undefined;
}

/** Test seam. */
export function _resetLocalTap(): void {
  listeners.clear();
  history = [];
  readGraph = null;
  failures = [];
}
