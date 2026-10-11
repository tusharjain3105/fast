import { type RecordedSignal, recordSignal } from "../hmr/registry";
import { queueNotification, runPropagation } from "./batch";
import { getActiveEffect, getActiveOwnerId } from "./context";
import { getDevtoolsHooks, nextDevId, takePendingName } from "./devtools-hooks";
import { isSSR } from "./env";
import { getErrorOwner, guardWithOwner } from "./owner";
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
// - In SSR mode subscribe() is a no-op — value get/set still work for data
//   passing during server rendering.
export function state<T>(initial: T): State<T> {
  let _value = initial;

  // Effects registered via the tracking context (used by compute()).
  // Stored separately so re-run functions receive no argument.
  const effects = new Set<() => void>();

  // External subscribers registered via .subscribe() — receive the new value.
  const subscribers = new Set<(value: T) => void>();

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
      // Skip notification when value has not changed (same reference).
      if (Object.is(_value, next)) return;
      _value = next;
      queueNotification(notify);
    },

    subscribe(cb: (value: T) => void): () => void {
      // In SSR, subscriptions are no-ops — return a safe cleanup function.
      if (isSSR) return () => {};

      // PRD-95: a callback subscribed inside an <ErrorBoundary> reports its throw there.
      const owner = getErrorOwner();
      if (owner === null) {
        subscribers.add(cb);
        return () => subscribers.delete(cb);
      }
      const guarded = guardWithOwner(owner, cb);
      subscribers.add(guarded);
      return () => subscribers.delete(guarded);
    },
  };

  // Dev-only (PRD-46): attribute this signal to the component currently being
  // built, so a hot replacement can carry its value across. A no-op when the
  // flag is off, and when the signal is created outside a component run.
  recordSignal(signal as unknown as RecordedSignal);

  return signal;
}
