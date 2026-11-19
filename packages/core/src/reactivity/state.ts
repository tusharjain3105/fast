import { type RecordedSignal, recordSignal } from "../hmr/registry";
import { queueNotification, runPropagation, scheduleSubscriberFlush } from "./batch";
import {
  countingSubscribers,
  getActiveEffect,
  getActiveOwnerId,
  markSignal,
  noteReactiveRead,
  noteSource,
  recordSubscriberCount,
} from "./context";
import { getDevtoolsHooks, nextDevId, takePendingDevName } from "./devtools-hooks";
import { isSSR } from "./env";
import { getErrorOwner, guardWithOwner, runUnowned } from "./owner";
import type { Persist } from "./persist";
import { _persistHook } from "./persist-hook";
import { _serverSignalWritten } from "./request-scope";
import { _makingServerWritable, constantState, ignoredServerWrite } from "./server-writes";
import { sharedStateGuard } from "./shared-state";
import { forEachSnapshot } from "./snapshot";

// Left as they are: their methods are the API, and a mapped type would strip them.
type KeptAsIs =
  | ((...args: never[]) => unknown)
  | Date
  | RegExp
  | Error
  | Promise<unknown>
  | WeakMap<object, unknown>
  | WeakSet<object>
  | { readonly value: unknown; subscribe(cb: never): unknown };

/**
 * `T` with every member read-only, all the way down: arrays become
 * `ReadonlyArray`, Map and Set their read-only views. Functions, Date, RegExp,
 * Error, Promise and signals are left as they are.
 */
export type DeepReadonly<T> = T extends KeptAsIs
  ? T
  : T extends ReadonlyMap<infer K, infer V>
    ? ReadonlyMap<DeepReadonly<K>, DeepReadonly<V>>
    : T extends ReadonlySet<infer V>
      ? ReadonlySet<DeepReadonly<V>>
      : T extends object
        ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
        : T;

// PRD-123: a state() holds a value you replace, never one you edit, so reads are
// typed read-only and an in-place edit (which would notify nobody) is a type error.
// The setter also takes the read-only form, so `{ ...s.value, a: 1 }` and
// `s.value.filter(...)` can be written back.
export interface State<T> {
  get value(): DeepReadonly<T>;
  set value(next: T | DeepReadonly<T>);
  peek(): DeepReadonly<T>;
  subscribe(cb: (value: DeepReadonly<T>) => void): () => void;
}

/** A state() made with `{ readonly: false }`: its value is typed mutable, as before PRD-123. */
export interface MutableState<T> {
  value: T;
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
}

export type StateOptions<T = unknown> = {
  /** false types `.value` as mutable. Runtime is identical either way. */
  readonly?: boolean;
  /**
   * Keep the value across reloads (PRD-140): a key for localStorage, or
   * `{ key, storage, version, migrate }`. "cookie" storage is rendered by the server.
   */
  persist?: Persist<T>;
};

// state<T>(initial, options?) — reactive value you replace.
//
// - Reading .value inside a withTracking() scope registers the active effect
//   as a dependency so it re-runs when the value changes.
// - Writing .value triggers all registered effects and external subscribers.
// - Only replacing .value notifies; editing inside the object does not, which
//   is why the value is typed read-only. store() is the primitive to edit in place.
// - In SSR mode subscribe() is a no-op, and a write is ignored (PRD-117): on the
//   server a state() is a constant holding its initial value.
type StateSubscriber<T> = { cb: (value: T) => void; active: boolean };

export function state<T>(
  initial: T,
  options: StateOptions<NoInfer<T>> & { readonly: false },
): MutableState<T>;
export function state<T>(initial: T, options?: StateOptions<NoInfer<T>>): State<T>;
export function state<T>(initial: T, options?: StateOptions<T>): MutableState<T> {
  const persisted =
    options?.persist === undefined
      ? null
      : _persistHook(
          options.persist,
          initial,
          () => true,
          (value) => value,
        );
  let _value = persisted === null ? initial : persisted.start;
  // Cookie storage on the server: each request renders its own stored value.
  const serverRead = persisted?.serverValue ?? null;
  const serverWritable = _makingServerWritable();

  // Effects registered via the tracking context (used by compute()).
  // Stored separately so re-run functions receive no argument.
  const effects = new Set<() => void>();

  // External subscribers registered via .subscribe(), receiving the new value.
  // A record goes inactive on unsubscribe, so a flush whose snapshot still holds
  // it skips it: one removed earlier in the same flush (its part of the page
  // disposed by an earlier subscriber, PRD-141) is never called.
  const subscribers = new Set<StateSubscriber<T>>();
  // One record per callback, for subscribe-once. Made on the first subscribe.
  let recordByCallback: Map<(value: T) => void, StateSubscriber<T>> | null = null;

  // Devtools: register this node so the reactivity graph can enumerate it. Id is
  // allocated only when devtools is enabled (one null check; zero cost otherwise).
  const __devId = getDevtoolsHooks() ? nextDevId("state") : "";
  getDevtoolsHooks()?.register({
    id: __devId,
    type: "state",
    ...takePendingDevName(),
    peek: () => _value,
  });

  // Set when a flush is scheduled, cleared when one runs: a write from another
  // subscriber in the same flush already delivered this value, so a flush still
  // queued behind it has nothing left to deliver.
  let subscribersOwed = false;

  // Stable notify reference — used as the batch queue key so multiple writes
  // inside a batch deduplicate to a single notification.
  //
  // The effect cascade runs inside runPropagation() so that compute() nodes
  // downstream defer their subscriber flushes until all deps in the graph have
  // been marked stale (preventing diamond-graph glitches). External subscribers
  // are flushed with the compute subscribers when the propagation scope ends: a
  // batch() flush is one scope, so they run after every signal in it settled.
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
      if (subscribers.size > 0) {
        subscribersOwed = true;
        scheduleSubscriberFlush(flushSubscribers);
      }
    });
    // Devtools observer — runs after all real notification work; never alters it.
    getDevtoolsHooks()?.recordChange(__devId);
  }

  function flushSubscribers(): void {
    if (!subscribersOwed) return;
    subscribersOwed = false;
    forEachSnapshot(subscribers, (record) => {
      if (record.active) record.cb(_value);
    });
  }

  const signal: MutableState<T> = {
    get value(): T {
      noteReactiveRead();
      // Register the active effect as a dependency if inside a tracking scope.
      if (!isSSR) {
        const effect = getActiveEffect();
        if (effect !== null) {
          effects.add(effect);
          noteSource(effects);
        }
        // Devtools: record an edge from this state to the consuming node.
        const hooks = getDevtoolsHooks();
        if (hooks) {
          const ownerId = getActiveOwnerId();
          if (ownerId) hooks.recordEdge(__devId, ownerId);
        }
      }
      if (serverRead !== null && isSSR) return serverRead() ?? _value;
      return _value;
    },

    // Read the current value without registering a tracking dependency.
    peek(): T {
      if (serverRead !== null && isSSR) return serverRead() ?? _value;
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
      persisted?.written();
    },

    subscribe(cb: (value: T) => void): () => void {
      // In SSR, subscriptions are no-ops — return a safe cleanup function.
      if (isSSR) return () => {};

      // PRD-95: a callback subscribed inside an <ErrorBoundary> reports its throw
      // there. The record is remembered per callback to keep subscribe-once.
      recordByCallback ??= new Map();
      let record = recordByCallback.get(cb);
      if (record === undefined) {
        const owner = getErrorOwner();
        record = { cb: owner === null ? cb : guardWithOwner(owner, cb), active: true };
        recordByCallback.set(cb, record);
        subscribers.add(record);
      }
      const subscribed = record;
      return () => {
        // An old unsubscribe called again must not drop a newer record.
        if (recordByCallback?.get(cb) !== subscribed) return;
        subscribed.active = false;
        subscribers.delete(subscribed);
        recordByCallback.delete(cb);
      };
    },
  };

  // Dev-only (PRD-46): attribute this signal to the component currently being
  // built, so a hot replacement can carry its value across. A no-op when the
  // flag is off, and when the signal is created outside a component run.
  recordSignal(signal as unknown as RecordedSignal);
  if (countingSubscribers()) recordSubscriberCount(signal, () => effects.size + subscribers.size);

  // Dev-only (PRD-116): a guarded signal gets its own setter, so an unguarded one
  // keeps the plain setter above with no check in it.
  const guard = sharedStateGuard("state");
  if (guard !== null) guardWrites(signal, guard);

  persisted?.connect({
    apply: (value) => {
      signal.value = value;
    },
    current: () => _value,
  });

  return markSignal(signal);
}

function guardWrites<T>(signal: MutableState<T>, guard: () => void): void {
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
