import { queueNotification, runPropagation } from "./batch";
import { getActiveEffect } from "./context";
import { isSSR } from "./env";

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

  // Stable notify reference — used as the batch queue key so multiple writes
  // inside a batch deduplicate to a single notification.
  //
  // The effect cascade runs inside runPropagation() so that compute() nodes
  // downstream defer their subscriber flushes until all deps in the graph have
  // been marked stale (preventing diamond-graph glitches). External subscribers
  // are called after the propagation scope returns.
  function notify(): void {
    runPropagation(() => {
      Array.from(effects).forEach((e) => {
        e();
      });
    });
    Array.from(subscribers).forEach((s) => {
      s(_value);
    });
  }

  return {
    get value(): T {
      // Register the active effect as a dependency if inside a tracking scope.
      if (!isSSR) {
        const effect = getActiveEffect();
        if (effect !== null) {
          effects.add(effect);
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

      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
  };
}
