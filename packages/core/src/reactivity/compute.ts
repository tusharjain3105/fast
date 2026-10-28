import { queueNotification, scheduleSubscriberFlush } from "./batch";
import {
  type CleanupScope,
  createCleanupScope,
  disposeScope,
  getCleanupScope,
  onScopeDispose,
  runInCleanupScope,
} from "./cleanup";
import {
  _trackInto,
  countingSubscribers,
  type Effect,
  getActiveEffect,
  getActiveOwnerId,
  getReactiveReadCount,
  isSignal,
  markSignal,
  noteReactiveRead,
  noteSource,
  recordSubscriberCount,
  unlinkEffect,
  withTracking,
} from "./context";
import { getDevtoolsHooks, nextDevId, takePendingDevName } from "./devtools-hooks";
import { isSSR } from "./env";
import {
  buildInScope,
  childScope,
  getErrorOwner,
  guardWithOwner,
  type OwnerScope,
  retireScope,
  runUnowned,
} from "./owner";
import { currentRequestKey, serverWriteGeneration } from "./request-scope";
import { forEachSnapshot } from "./snapshot";

export interface Computed<T> {
  readonly value: T;
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
}

// compute<T>(getter) — lazy, memoized derived value.
//
// The getter is not called until .value or peek() is first read. The result is cached
// and only re-computed when a tracked dependency (state() or store()) changes.
//
// Dependency tracking uses the same active-effect stack as state() and store().
// Before running the getter, compute() pushes a scoped invalidation function
// onto the stack. Any reads inside the getter register that function as a
// subscriber. On dep change, the function fires and marks the cache as stale.
//
// Generation IDs prevent stale closures from causing spurious re-evaluations:
// each call to evaluate() increments _evalId. Closures from prior evaluations
// check the ID before firing — if it no longer matches, they are no-ops.
// This correctly handles dynamic deps (e.g. conditional reads) without
// requiring explicit unsubscription from the underlying state/store internals.
type SubscriberRecord<T> = { cb: (value: T) => void; last: T; active: boolean };

export function compute<T>(getter: () => T): Computed<T> {
  let _stale = true;

  // Intentionally uninitialized — _stale=true guarantees evaluate() runs
  // before _cache is ever returned.
  let _cache = undefined as unknown as T;

  // Incremented on each evaluation. Scoped invalidation closures capture
  // their creation ID and become no-ops once a newer evaluation has run.
  let _evalId = 0;

  // Whether the last run registered its deps. A run during SSR does not, so a
  // client subscribe has to run it again even though it is fresh.
  let _tracked = false;

  // The request the last server run belonged to (PRD-117). A server run tracks
  // nothing, so its value is reused only within that request: a module-level
  // compute over url is right for every request. Null after a browser run.
  // Weak, so a module-level compute does not keep the last request alive.
  let _serverKey: WeakRef<object> | null = null;
  // serverWriteGeneration at the last server run: a later accepted write
  // (Fast's own, or the app's under constantState: false) makes it run again.
  let _serverGeneration = 0;

  // Effects registered by an outer compute() via the tracking context.
  // When this compute's cache is invalidated, we propagate to outer computes
  // so their caches are also marked stale.
  const effects = new Set<() => void>();

  // External subscriptions registered via .subscribe(), each holding the last
  // value it was given. The comparison is per subscriber, not against the last
  // computed value: another subscriber can read this compute during a flush and
  // re-evaluate it before our own flush runs, and comparing against that fresh
  // cache would see "no change" and drop the update for everyone else (PRD-86).
  // Records rather than a Map so the flush loop does no keyed lookups.
  const subscribers = new Set<SubscriberRecord<T>>();
  // Looked up only in subscribe and unsubscribe: one record per callback, so the
  // same cb subscribed twice is called once and either unsubscribe removes it.
  const recordByCallback = new Map<(value: T) => void, SubscriberRecord<T>>();

  // Devtools: register this compute node. peek returns the last cached value
  // (best-effort, side-effect-free — does not force a re-evaluation).
  const __devId = getDevtoolsHooks() ? nextDevId("compute") : "";
  getDevtoolsHooks()?.register({
    id: __devId,
    type: "compute",
    ...takePendingDevName(),
    peek: () => _cache,
  });

  // PRD-95: a compute built inside an <ErrorBoundary> reports a throw from its
  // own run to the boundary. Chosen once here, so the flush stays one stable
  // reference (batch dedup keys on it) and an unowned compute runs no try. Its
  // subscribers are not covered: each owned one carries its own guard.
  const owner = getErrorOwner();
  const flush = owner === null ? unownedFlush : ownedFlush;

  // A flush never runs under a caller's owner: one that runs inside an owned
  // callback (a batch ending there) must not build into that callback's boundary.
  function unownedFlush(): void {
    if (getErrorOwner() === null) flushSubscribers();
    else runUnowned(flushSubscribers);
  }

  function ownedFlush(): void {
    if (getErrorOwner() === null) flushOwned();
    else runUnowned(flushOwned);
  }

  function flushOwned(): void {
    // Disposed after this flush was scheduled: its part of the page is gone.
    if (disposed) return;
    if (_stale) {
      try {
        evaluate();
      } catch (err) {
        owner?.handle(err);
        return;
      }
    }
    forEachSnapshot(subscribers, deliver);
  }

  function runGetter(): void {
    _cache = getter();
  }

  // An owned compute that builds DOM ({cond && <Widget />}) creates the widget's
  // computes in its getter. Each run is its own region, retired by the next run,
  // so a throw from a widget the compute has since replaced is dropped.
  let runScope: OwnerScope | null = null;
  function runOwnedGetter(): void {
    retireScope(runScope);
    runScope = childScope(owner);
    _cache = buildInScope(runScope, getter);
  }

  // PRD-141: made while a part of the page rendered, this compute goes with that
  // part. It keeps the subscriber sets its effect joined so disposing removes it
  // from them, and each run is a cleanup scope of its own, disposed by the next
  // run: what a getter that builds DOM made for the nodes it replaced goes too.
  // A compute made outside every scope runs its getter outside every scope, so a
  // module-level compute first read inside a branch never joins the branch.
  const runBody = owner === null ? runGetter : runOwnedGetter;
  const cleanupParent = isSSR ? null : getCleanupScope();
  const sources: Set<Set<Effect>> | null = cleanupParent === null ? null : new Set();
  let linkedEffect: Effect | null = null;
  let runCleanup: CleanupScope | null = null;
  let disposed = false;

  function runInOwnScope(): void {
    // A run that made nothing left its scope empty and unattached: reuse it, so
    // a compute over plain values allocates no scope per run.
    if (runCleanup === null || runCleanup.attached) {
      disposeScope(runCleanup);
      runCleanup = createCleanupScope(cleanupParent);
    }
    runInCleanupScope(runCleanup, runBody);
  }

  function runOutsideScopes(): void {
    if (getCleanupScope() === null) runBody();
    else runInCleanupScope(null, runBody);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    // Any scoped effect still held somewhere becomes a no-op.
    _evalId++;
    if (sources !== null) unlinkEffect(linkedEffect, sources);
    linkedEffect = null;
    disposeScope(runCleanup);
    runCleanup = null;
    for (const record of subscribers) record.active = false;
    subscribers.clear();
    recordByCallback.clear();
  }

  if (cleanupParent !== null) onScopeDispose(dispose);

  function evaluate(): void {
    const currentId = ++_evalId;

    // Scoped effect: fires when any dep changes during this evaluation.
    // The generation check ensures that after a subsequent evaluate(), the
    // old closure silently does nothing — it represents a now-stale dep set.
    const scopedEffect = () => {
      if (_evalId === currentId) queueNotification(notify);
    };

    // Devtools: dependency set is rebuilt on each evaluation — drop the old edges.
    getDevtoolsHooks()?.clearEdges(__devId);

    // withTracking sets activeEffect to scopedEffect while getter runs.
    // Any state()/store() read inside getter calls getActiveEffect() and
    // registers scopedEffect as a subscriber for that signal/path. The ownerId
    // (devtools-only) lets those reads attribute their edge to this compute.
    if (disposed) {
      // Still readable: one untracked run, joining nothing.
      withTracking(null, runOutsideScopes);
    } else if (sources === null) {
      withTracking(scopedEffect, runOutsideScopes, __devId);
    } else {
      // The previous run's effect is already a no-op; dropping it keeps the
      // sets this compute must leave on dispose to the current run's.
      unlinkEffect(linkedEffect, sources);
      linkedEffect = scopedEffect;
      _trackInto(scopedEffect, sources, runInOwnScope, __devId);
    }

    _stale = false;
    _tracked = !isSSR;
    if (isSSR) {
      const key = currentRequestKey();
      if (_serverKey?.deref() !== key) _serverKey = new WeakRef(key);
      _serverGeneration = serverWriteGeneration;
    } else {
      _serverKey = null;
    }
  }

  // On the server: stale unless the last run was for this same request, with
  // no server write accepted since.
  function needsRun(): boolean {
    if (_stale) return true;
    if (!isSSR) return false;
    return (
      _serverGeneration !== serverWriteGeneration || _serverKey?.deref() !== currentRequestKey()
    );
  }

  // Stable reference — used as the batch queue key so N dep changes inside
  // one batch() deduplicate to exactly one notify() call.
  //
  // Separated into two phases:
  //   Phase 1 (notify): mark stale, propagate to outer computes, schedule the
  //     subscriber flush. The flush is deferred when called inside a propagation
  //     cascade (state.notify / store.notifier wraps effects in runPropagation).
  //     This prevents the diamond glitch — d reads stale c if flushed too early.
  //   Phase 2 (flushSubscribers): called after all deps in the graph have been
  //     invalidated; evaluates once with fully-settled dep values and notifies
  //     external subscribers only if the result changed.
  //
  // Both functions are stable references so the Set deduplicates them when
  // the same compute is reachable via multiple paths (diamond graph).
  function notify(): void {
    if (disposed) return;
    _stale = true;

    // Schedule subscriber notification — deferred if inside a propagation scope.
    if (subscribers.size > 0) {
      scheduleSubscriberFlush(flush);
    }

    // Propagate stale-marking to any outer compute() that depends on this one.
    // Snapshot required: evaluate() inside flushSubscribers re-registers a new
    // scoped effect on this node, which would be visited again without snapshotting,
    // causing an infinite loop.
    forEachSnapshot(effects, (e) => {
      e();
    });

    // Devtools observer — after propagation; the graph re-reads peek() on flush.
    getDevtoolsHooks()?.recordChange(__devId);
  }

  function flushSubscribers(): void {
    if (disposed) return;
    // An early reader in this flush may already have re-evaluated: reuse its run.
    // Checked once, not per subscriber: a subscriber that writes a dep runs this
    // compute's nested flush before its write returns, so the compute is fresh
    // again when the loop moves on, and deliver() reads _cache live.
    if (_stale) evaluate();
    forEachSnapshot(subscribers, deliver);
  }

  // Stable reference so a flush allocates no closure: this runs once per
  // subscriber per write, the hottest loop a wide compute has.
  function deliver(record: SubscriberRecord<T>): void {
    // An unsubscribe earlier in this flush leaves the record in the snapshot.
    if (!record.active || Object.is(record.last, _cache)) return;
    record.last = _cache;
    record.cb(_cache);
  }

  const computed: Computed<T> = {
    get value(): T {
      noteReactiveRead();
      // Register any active outer compute/withTracking effect as a dependent.
      // Must capture activeEffect BEFORE evaluate() temporarily changes it.
      if (!isSSR) {
        const effect = getActiveEffect();
        if (effect !== null) {
          effects.add(effect);
          noteSource(effects);
        }
        // Devtools: edge from this compute to the consuming (outer) node.
        const hooks = getDevtoolsHooks();
        if (hooks) {
          const ownerId = getActiveOwnerId();
          if (ownerId) hooks.recordEdge(__devId, ownerId);
        }
      }

      if (needsRun()) evaluate();
      return _cache;
    },

    // Read the current value without subscribing the caller. A stale compute is
    // evaluated and cached, so a later .value reuses this run instead of calling
    // the getter again: during SSR a second run re-allocates event ids (PRD-84).
    // evaluate() tracks under this compute's own scoped effect, never the caller's.
    peek(): T {
      if (needsRun()) evaluate();
      return _cache;
    },

    subscribe(cb: (value: T) => void): () => void {
      // In SSR, subscriptions are no-ops — value reads still work for data passing.
      if (isSSR || disposed) return () => {};

      // Re-evaluate on subscribe unless the last run is fresh and tracked. A
      // compute evaluated during SSR (where dep tracking is disabled) and later
      // subscribed to on the client must run again: without it, no scopedEffect
      // is registered on deps and no notification will ever fire. A fresh,
      // tracked run is kept: h() reads .value, puts that run's nodes on screen,
      // then subscribes, and a second run would orphan what is shown (PRD-95).
      if (_stale || !_tracked) evaluate();

      if (!recordByCallback.has(cb)) {
        // Subscribing means "I already have the current value", so a callback
        // re-added mid-flush is not re-notified for that flush.
        const subscriberOwner = getErrorOwner();
        const callback = subscriberOwner === null ? cb : guardWithOwner(subscriberOwner, cb);
        const record: SubscriberRecord<T> = { cb: callback, last: _cache, active: true };
        subscribers.add(record);
        recordByCallback.set(cb, record);
      }
      return () => {
        const record = recordByCallback.get(cb);
        if (record === undefined) return;
        record.active = false;
        subscribers.delete(record);
        recordByCallback.delete(cb);
      };
    },
  };
  if (countingSubscribers()) recordSubscriberCount(computed, () => effects.size + subscribers.size);
  return markSignal(computed);
}

// A JSX read rooted at an import: the compiler cannot tell a store from a
// constant in another module, so the first run decides. A read that touched no
// reactive source returns its plain value, so a component prop gets the export
// itself and the DOM gets no markers. Otherwise the Computed comes back already
// evaluated, reusing that run. Server and client read the same sources, so both
// choose alike and hydration ids stay aligned.
export function _readImported<T>(read: () => T): T | Computed<T> {
  const computed = compute(read);
  const before = getReactiveReadCount();
  const value = computed.peek();
  return getReactiveReadCount() === before ? value : computed;
}

// A bare import tested in JSX (`!!preset`, `mode && ...`, `mode === "x"`): the
// compiler cannot tell a state() or compute() from a constant, and a signal
// object is always truthy. Only a branded signal is unwrapped; anything else is
// returned without touching its properties. Reading .value counts as a reactive
// read, so the enclosing _readImported() returns a Computed exactly when a signal
// was unwrapped (PRD-114).
export function _unwrapImported(value: unknown): unknown {
  return isSignal(value) ? value.value : value;
}
