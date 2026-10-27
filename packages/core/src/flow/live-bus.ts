// PRD-150 FR5: which runs changed, for the live streams of the pages showing them. A
// change names a run and nothing else: each stream reads the run from the store and
// builds its own push, so a change that rolled back or repeats pushes nothing new.
//
// One process fans out in memory. Several share changes over a pub/sub bridge
// (`flows.pubsub`, an @fast/cache instance on Redis), each re-reading the shared store.

export interface FlowRunChange {
  readonly flow: string;
  readonly runId: string;
  /** The run's per key: a user's streams follow their key, so a new run reaches them. */
  readonly key: string;
  /** A visitor's ended run was replaced by a new one: its streams reconnect to follow that. */
  readonly moved?: true;
}

/** Cross-process pub/sub: an @fast/cache `Cache` fits as it is. */
export interface FlowLiveBridge {
  publish(channel: string, payload: unknown): Promise<void>;
  subscribe(channel: string, handler: (payload: unknown) => void): Promise<() => Promise<void>>;
}

export const FLOW_LIVE_CHANNEL = "fast:flow-live";

type Listener = (change: FlowRunChange) => void;

const topics = new Map<string, Set<Listener>>();
let queued = new Map<string, FlowRunChange>();
let flushQueued = false;
let bridge: FlowLiveBridge | null = null;
let leaveBridge: (() => Promise<void>) | null = null;
// Tells this process's own messages apart when the bridge echoes them back.
const origin = `${process.pid}-${crypto.randomUUID()}`;

export function runTopic(runId: string): string {
  return `run:${runId}`;
}

export function keyTopic(flow: string, key: string): string {
  return `key:${flow}\u0000${key}`;
}

/** Calls `listener` with each change to the runs `topic` names; returns the unsubscribe. */
export function watchFlowTopic(topic: string, listener: Listener): () => void {
  let listeners = topics.get(topic);
  if (!listeners) {
    listeners = new Set();
    topics.set(topic, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = topics.get(topic);
    current?.delete(listener);
    if (current && Object.is(current.size, 0)) topics.delete(topic);
  };
}

function dispatch(change: FlowRunChange): void {
  const targets = change.moved
    ? [runTopic(change.runId)]
    : [runTopic(change.runId), keyTopic(change.flow, change.key)];
  for (const topic of targets) {
    for (const listener of [...(topics.get(topic) ?? [])]) {
      try {
        listener(change);
      } catch {
        // One broken stream must not stop the others.
      }
    }
  }
}

function flush(): void {
  flushQueued = false;
  const changes = [...queued.values()];
  queued = new Map();
  for (const change of changes) {
    dispatch(change);
    // This process's pages already have it; the other processes miss this one change.
    void bridge?.publish(FLOW_LIVE_CHANNEL, { origin, change }).catch((error: unknown) => {
      console.error("[flows] live update not shared with other processes:", error);
    });
  }
}

// Called inside a store transaction, so the streams read the run once it has committed.
function queue(change: FlowRunChange): void {
  if (Object.is(topics.size, 0) && Object.is(bridge, null)) return;
  queued.set(change.moved ? `${change.runId}:moved` : change.runId, change);
  if (flushQueued) return;
  flushQueued = true;
  queueMicrotask(flush);
}

/** The run may have changed: every step, timer, expiry and operator action calls this. */
export function flowRunChanged(run: {
  readonly id: string;
  readonly flow: string;
  readonly key: string;
}): void {
  queue({ flow: run.flow, runId: run.id, key: run.key });
}

/** A visitor's run was replaced by a new one, which its cookie now names. */
export function flowRunMoved(run: {
  readonly id: string;
  readonly flow: string;
  readonly key: string;
}): void {
  queue({ flow: run.flow, runId: run.id, key: run.key, moved: true });
}

function isChange(value: unknown): value is FlowRunChange {
  if (typeof value !== "object" || Object.is(value, null)) return false;
  const change = value as Partial<FlowRunChange>;
  return (
    typeof change.flow === "string" &&
    typeof change.runId === "string" &&
    typeof change.key === "string"
  );
}

function receive(message: unknown): void {
  if (typeof message !== "object" || Object.is(message, null)) return;
  const { origin: from, change } = message as { origin?: unknown; change?: unknown };
  if (Object.is(from, origin) || !isChange(change)) return;
  dispatch(change.moved ? { ...change, moved: true } : change);
}

/** Shares changes with other processes over `next`; null goes back to this process only. */
export async function _setFlowLiveBridge(next: FlowLiveBridge | null): Promise<void> {
  const leave = leaveBridge;
  leaveBridge = null;
  bridge = null;
  await leave?.();
  if (Object.is(next, null)) return;
  leaveBridge = await (next as FlowLiveBridge).subscribe(FLOW_LIVE_CHANNEL, receive);
  bridge = next;
}

/** Test seam: how many streams are subscribed, over every topic. */
export function _flowLiveListenerCount(): number {
  let count = 0;
  for (const listeners of topics.values()) count += listeners.size;
  return count;
}
