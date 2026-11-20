// Dev only (PRD-85 FR3): what the bridge records, handed to the mini studio in the same page,
// so the overlay needs no socket of its own. The bridge publishes each frame's batch here and
// lends its graph; the mini studio subscribes. Either may load first: a late subscriber is
// given what came before it.

import type { GraphSnapshot } from "./graph";
import { clampText, type LiveMessage, type TabMessage } from "./live";

type Listener = (message: TabMessage) => void;

// Enough for the page message and the last few actions, errors and hot updates.
const HISTORY_MAX = 50;
// How long a failed server call waits for its caller's rejection; enough for a slow body.
const FAILURE_WINDOW_MS = 5_000;
// Failures nobody claims (the mini studio is off, or the app caught them) are dropped past this.
const FAILURES_MAX = 20;
// What the rpc client throws when the answer carries no message of its own.
const CLIENT_FALLBACK = /^Server call failed( \(\d+\))?$/;

interface Failure {
  at: number;
  /** The `error` the answer's body carries, once read; null when it has none. */
  message: string | null;
  known: boolean;
  /** A rejection claimed before the body was read, and how to hand it back if not this call's. */
  held: { reason: Error; giveBack: (reason: Error) => void } | null;
}

const listeners = new Set<Listener>();
let history: TabMessage[] = [];
let readGraph: (() => GraphSnapshot) | null = null;
let failures: Failure[] = [];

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

/**
 * The bridge: a server call just failed (5xx or no answer), before its caller hears of it.
 * `message` is the error its body carries, which is what the rpc client will throw.
 */
export function _noteServerFailure(message: Promise<string | null>): void {
  prune();
  if (failures.length >= FAILURES_MAX) failures.shift();
  const failure: Failure = { at: Date.now(), message: null, known: false, held: null };
  failures.push(failure);
  const learn = (text: string | null): void => {
    failure.message = text;
    failure.known = true;
    const held = failure.held;
    if (held === null) return;
    failure.held = null;
    if (!matches(held.reason, text)) held.giveBack(held.reason);
  };
  message.then(learn, () => learn(null));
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

function prune(): void {
  const since = Date.now() - FAILURE_WINDOW_MS;
  failures = failures.filter((failure) => failure.at >= since && failure.held === null);
}

function matches(reason: Error, message: string | null): boolean {
  if (message === null) return CLIENT_FALLBACK.test(reason.message);
  // The bridge clamps the body's message; the rpc client throws it whole.
  return Object.is(reason.message, message) || Object.is(clampText(reason.message), message);
}

/**
 * Whether `reason` is the rejection of a server call that just failed: the error its body
 * named, or the client's own fallback. Each failure is claimed once. A rejection that comes
 * before the body was read is held, and handed back through `giveBack` if it was not the
 * call's after all.
 */
export function claimServerRejection(reason: unknown, giveBack: (reason: Error) => void): boolean {
  if (!(reason instanceof Error)) return false;
  prune();
  const known = failures.find((failure) => failure.known && matches(reason, failure.message));
  if (known !== undefined) {
    failures = failures.filter((failure) => failure !== known);
    return true;
  }
  const waiting = failures.find((failure) => !failure.known);
  if (waiting === undefined) return false;
  waiting.held = { reason, giveBack };
  return true;
}

/** Test seam. */
export function _resetLocalTap(): void {
  listeners.clear();
  history = [];
  readGraph = null;
  failures = [];
}
