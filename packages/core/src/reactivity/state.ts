import { type RecordedSignal, recordSignal } from "../hmr/registry";
import { queueNotification, runPropagation } from "./batch";
import { getActiveEffect, getActiveOwnerId, markSignal, noteReactiveRead } from "./context";
import { getDevtoolsHooks, nextDevId, takePendingName } from "./devtools-hooks";
import { isSSR } from "./env";
import { type ErrorOwner, getErrorOwner, guardWithOwner, runUnowned } from "./owner";
import { _serverSignalWritten } from "./request-scope";
import { _makingServerWritable, constantState, ignoredServerWrite } from "./server-writes";
import { sharedStateGuard } from "./shared-state";
import { forEachSnapshot } from "./snapshot";

export interface State<T> {
  value: T;
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
}

// state<T>(initial) — shallow reactive primitive.
//
// - Reading .value inside a withTracking() scope registers the active effect
//   as a dependency so it re-runs when the value changes.
// - Writing .value triggers all registered effects and external subscribers.
// - In SSR mode subscribe() is a no-op, and a write is ignored (PRD-117): on the
//   server a state() is a constant holding its initial value.
export function state<T>(initial: T): State<T> {
  let _value = initial;
  const serverWritable = _makingServerWritable();

  // Effects registered via the tracking context (used by compute()).
  // Stored separately so re-run functions receive no argument.
  const effects = new Set<() => void>();

  // External subscribers registered via .subscribe() — receive the new value.
  const subscribers = new Set<(value: T) => void>();
  // Created on the first subscribe inside an <ErrorBoundary>; null otherwise.
  let guardedByCallback: Map<(value: T) => void, (value: T) => void> | null = null;

  function guardOnce(owner: ErrorOwner, cb: (value: T) => void): (value: T) => void {
    const guarded = guardWithOwner(owner, cb);
    guardedByCallback ??= new Map();
    guardedByCallback.set(cb, guarded);
    return guarded;
  }

  // Devtools: register this node so the reactivity graph can enumerate it. Id is
  // allocated only when devtools is enabled (one null check; zero cost otherwise).
  const __devId = getDevtoolsHooks() ? nextDevId("state") : "";
  getDevtoolsHooks()?.register({
    id: __devId,
    type: "state",
    name: takePendingName(),
    peek: () => _value,
  });

  // Stable notify reference — used as the batch queue key so multiple writes
  // inside a batch deduplicate to a single notification.
  //
  // The effect cascade runs inside runPropagation() so that compute() nodes
  // downstream defer their subscriber flushes until all deps in the graph have
  // been marked stale (preventing diamond-graph glitches). External subscribers
  // are called after the propagation scope returns.
  function notify(): void {
    // Written from inside an owned callback: notify with no owner, so unowned
    // subscribers do not build into the writer's boundary (PRD-95).
    if (getErrorOwner() !== null) {
      runUnowned(notify);
      return;
    }
    runPropagation(() => {
      forEachSnapshot(effects, (e) => {
        e();
      });
    });
    forEachSnapshot(subscribers, (s) => {
      s(_value);
    });
    // Devtools observer — runs after all real notification work; never alters it.
    getDevtoolsHooks()?.recordChange(__devId);
  }

  const signal: State<T> = {
    get value(): T {
      noteReactiveRead();
      // Register the active effect as a dependency if inside a tracking scope.
      if (!isSSR) {
        const effect = getActiveEffect();
        if (effect !== null) {
          effects.add(effect);
        }
        // Devtools: record an edge from this state to the consuming node.
        const hooks = getDevtoolsHooks();
        if (hooks) {
          const ownerId = getActiveOwnerId();
          if (ownerId) hooks.recordEdge(__devId, ownerId);
        }
      }
      return _value;
    },

    // Read the current value without registering a tracking dependency.
    peek(): T {
      return _value;
    },

    set value(next: T) {
      if (isSSR && constantState && !serverWritable) {
        ignoredServerWrite("state");
        return;
      }
      // Skip notification when value has not changed (same reference).
      if (Object.is(_value, next)) return;
      _value = next;
      // Server computes track nothing: a new epoch makes them re-read this write.
      if (isSSR) _serverSignalWritten();
      queueNotification(notify);
    },

    subscribe(cb: (value: T) => void): () => void {
      // In SSR, subscriptions are no-ops — return a safe cleanup function.
      if (isSSR) return () => {};

      // PRD-95: a callback subscribed inside an <ErrorBoundary> reports its throw
      // there. The wrapper is remembered per callback to keep subscribe-once.
      const owner = getErrorOwner();
      const entry =
        guardedByCallback?.get(cb) ??
        (owner === null || subscribers.has(cb) ? cb : guardOnce(owner, cb));
      subscribers.add(entry);
      return () => {
        subscribers.delete(entry);
        // An old unsubscribe called again must not drop a newer guard's entry.
        if (entry !== cb && guardedByCallback?.get(cb) === entry) guardedByCallback.delete(cb);
      };
    },
  };

  // Dev-only (PRD-46): attribute this signal to the component currently being
  // built, so a hot replacement can carry its value across. A no-op when the
  // flag is off, and when the signal is created outside a component run.
  recordSignal(signal as unknown as RecordedSignal);

  // Dev-only (PRD-116): a guarded signal gets its own setter, so an unguarded one
  // keeps the plain setter above with no check in it.
  const guard = sharedStateGuard("state");
  if (guard !== null) guardWrites(signal, guard);

  return markSignal(signal);
}

function guardWrites<T>(signal: State<T>, guard: () => void): void {
  const plain = Object.getOwnPropertyDescriptor(signal, "value");
  const plainSet = plain?.set;
  if (plain === undefined || plainSet === undefined) return;
  Object.defineProperty(signal, "value", {
    ...plain,
    set(next: T): void {
      guard();
      plainSet.call(signal, next);
    },
  });
}
